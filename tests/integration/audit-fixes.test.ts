// Regression tests for the self-audit findings (PR 11), against the local Supabase.
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { UIMessage } from "ai";
import type { Db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { readColors, readFontName } from "@/lib/brand-kit";
import { getBrandKit, updateBrandKit, uploadAsset } from "@/server/services/brand";
import { checkIncoming, currentSession, loadHistory, recordToolOutput, saveMessages } from "@/server/services/chat";
import { editVariantText, generateAds, regenerateVariant, type GenerationDeps } from "@/server/services/generation";
import { exportApproved, getBoard } from "@/server/services/review";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { storageClient } from "@/server/clients/storage";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

const bold = readFileSync(path.join(process.cwd(), "src/server/render/fonts/Inter-Bold.woff"));
const scene = sharp({ create: { width: 768, height: 1376, channels: 3, background: "#c9b8a6" } }).png().toBuffer();
const photo = sharp({ create: { width: 400, height: 400, channels: 3, background: "#FDDFEA" } }).png().toBuffer();

async function brand(status = "ready", fonts: Record<string, string> = { heading: "Exo2", body: "Roboto" }) {
  const row = await brandsRepo(db).insert({ store_url: `https://audit-${crypto.randomUUID().slice(0, 8)}.example`, research_status: status, name: "Loopy", fonts });
  created.push(row.id);
  return row;
}

async function withCampaign() {
  const b = await brand();
  await productsRepo(db).upsertCatalog(b.id, [
    { source: "shopify", external_id: "p1", title: "Lace Floral", description: null, url: null, price: 42, compare_at_price: null, currency: "USD", available: true, image_urls: ["https://cdn.example/p.jpg"] },
  ]);
  const products = await productsRepo(db).listByBrand(b.id);
  const session = await currentSession(b.id, db);
  const campaign = await campaignsRepo(db).insertWithProducts({ brand_id: b.id, session_id: session.id, name: "Holiday" }, products.map((p) => p.id));
  return { brand: b, campaign, products };
}

function deps(products: { id: string }[], overrides: Partial<GenerationDeps> = {}): GenerationDeps {
  return {
    db,
    limits: { perHour: 100_000, perDay: 100_000 },
    writeCopy: async () => ({ ads: [0, 1, 2, 3].map((i) => ({ productId: products[0].id, angle: `angle ${i}`, headline: "Gift it", cta: "Shop now" })) }),
    generateImage: async () => ({ bytes: await scene, mediaType: "image/png", model: "fake" }),
    fetchPhoto: async () => photo,
    loadFonts: async () => ({ headline: { name: "Inter", data: bold, weight: 700 }, text: { name: "Inter", data: bold, weight: 700 } }),
    ...overrides,
  };
}

const userMessage = (id: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text: "hi" }] });

describe("chat", () => {
  it("refuses a message id that belongs to another chat", async () => {
    const [a, b] = await Promise.all([brand(), brand()]);
    const [sa, sb] = await Promise.all([currentSession(a.id, db), currentSession(b.id, db)]);
    const id = `msg-${crypto.randomUUID()}`;
    await saveMessages(sb.id, [userMessage(id)], db);
    await expect(checkIncoming(sa.id, userMessage(id), [], db)).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses an assistant message that isn't a stored one", async () => {
    const a = await currentSession((await brand()).id, db);
    const assistant: UIMessage = { id: `msg-${crypto.randomUUID()}`, role: "assistant", parts: [{ type: "text", text: "made up" }] };
    await expect(checkIncoming(a.id, assistant, [], db)).rejects.toBeInstanceOf(ValidationError);
  });

  it("records a stop card's result in the stored chat", async () => {
    const a = await currentSession((await brand()).id, db);
    const assistant = {
      id: `msg-${crypto.randomUUID()}`,
      role: "assistant",
      parts: [{ type: "tool-confirmBrandKit", toolCallId: "call-1", state: "input-available", input: {} }],
    } as unknown as UIMessage;
    await saveMessages(a.id, [assistant], db);
    await recordToolOutput(a.id, "call-1", { confirmed: true }, db);
    const [stored] = await loadHistory(a.id, db);
    expect(stored.parts[0]).toMatchObject({ state: "output-available", output: { confirmed: true } });
  });
});

describe("brand kit", () => {
  it("merges fonts from chat instead of blanking the text font or the uploaded headline font", async () => {
    const b = await brand();
    const font = await uploadAsset(b.id, "font", { name: "Brand.woff", type: "font/woff", bytes: Buffer.from("wOFF") }, db);
    await brandsRepo(db).update(b.id, { fonts: { heading: "Exo2", body: "Roboto", headingAssetId: font.id } });
    const kit = await updateBrandKit(b.id, { fonts: { heading: "Futura" } }, db);
    expect(kit.fonts).toEqual({ heading: "Futura", body: "Roboto", headingAssetId: font.id });
  });

  it("keeps 3- and 8-digit hex colors and reads one long font stack", async () => {
    expect(readColors(["#000", { hex: "#FF5A5FCC" }, "#8fe8b3", "red"])).toEqual(["#000000", "#FF5A5F", "#8FE8B3"]);
    expect(readFontName('"Helvetica Neue", Helvetica, Arial, "Segoe UI", Roboto, sans-serif')).toBe("Helvetica Neue");
    const b = await brand("needs_confirmation", { heading: '"Helvetica Neue", Helvetica, Arial, "Segoe UI", Roboto, sans-serif', body: "Roboto" });
    expect((await getBrandKit(b.id, db)).fonts).toMatchObject({ heading: "Helvetica Neue", body: "Roboto" });
  });
});

describe("generation", () => {
  it("refuses a second generateAds for the same campaign while the first is still writing copy", async () => {
    const { brand: b, campaign, products } = await withCampaign();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const slowCopy = deps(products, {
      writeCopy: async () => {
        await gate;
        return { ads: [0, 1, 2, 3].map((i) => ({ productId: products[0].id, angle: `a${i}`, headline: "Gift it", cta: "Shop now" })) };
      },
    });
    const first = generateAds(b.id, campaign.id, slowCopy);
    await new Promise((r) => setTimeout(r, 100));
    await expect(generateAds(b.id, campaign.id, deps(products))).rejects.toThrow(/Already generating/);
    release();
    await first;
    expect((await getBoard(b.id, campaign.id, db)).ads).toHaveLength(4);
  });

  it("a failing render kit leaves no ads or rows behind", async () => {
    const { brand: b, campaign, products } = await withCampaign();
    await expect(generateAds(b.id, campaign.id, deps(products, { loadFonts: async () => Promise.reject(new Error("font fetch failed")) }))).rejects.toThrow(/font fetch failed/);
    expect((await getBoard(b.id, campaign.id, db)).ads).toHaveLength(0);
  });

  it("a guide image used for v2 isn't mentioned in v3's prompt when v3 has no guide", async () => {
    const { brand: b, campaign, products } = await withCampaign();
    await generateAds(b.id, campaign.id, deps(products));
    const v1 = (await getBoard(b.id, campaign.id, db)).ads[0].variants[0];
    const guidePng = await sharp({ create: { width: 200, height: 300, channels: 3, background: "#203040" } }).png().toBuffer();
    const guide = await uploadAsset(b.id, "guide_image", { name: "g.png", type: "image/png", bytes: guidePng }, db);
    const prompts: string[] = [];
    const recording = deps(products, {
      generateImage: async ({ prompt }) => {
        prompts.push(prompt);
        return { bytes: await scene, mediaType: "image/png", model: "fake" };
      },
    });
    const v2 = await regenerateVariant(b.id, v1.id, { feedback: "moodier", guideAssetId: guide.id, guideStrength: "close" }, recording);
    await regenerateVariant(b.id, v2.variantId, { feedback: "brighter" }, recording);
    expect(prompts[0]).toContain("Image 2 is a layout reference");
    expect(prompts[1]).not.toContain("Image 2");
    expect(prompts[1]).toContain("moodier");
    expect(prompts[1]).toContain("brighter");
  });

  it("editVariantText works when the product left the catalog, and deletes the replaced image", async () => {
    const { brand: b, campaign, products } = await withCampaign();
    await generateAds(b.id, campaign.id, deps(products));
    const v1 = (await getBoard(b.id, campaign.id, db)).ads[0].variants[0];
    const { data: before } = await db.from("ad_variants").select("image_path").eq("id", v1.id).single();
    await db.from("campaign_products").delete().eq("campaign_id", campaign.id);
    await editVariantText(b.id, v1.id, { headline: "Gift the glow", cta: "Shop now" }, deps(products));
    await expect(storageClient(db).download("ads", before!.image_path!)).rejects.toThrow();
  });
});

describe("export", () => {
  it("an unknown brand is not found, not 'nothing approved'", async () => {
    await expect(exportApproved(crypto.randomUUID(), null, db)).rejects.toBeInstanceOf(NotFoundError);
  });
});
