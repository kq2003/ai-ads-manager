// Test cases 16, 17 and 18 (Technical Design section 8): generation against the local Supabase
// (database + Storage), with the text and image models replaced by fakes.
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Db } from "@/server/db";
import { ExternalServiceError, PreconditionError } from "@/lib/errors";
import type { AdCopy, VariantDataPart } from "@/lib/ads";
import { generateAds, listAds, retryVariant, type GenerationDeps } from "@/server/services/generation";
import { getBoard } from "@/server/services/review";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { sessionsRepo } from "@/server/repositories/sessions";
import { storageClient } from "@/server/clients/storage";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

const bold = readFileSync(path.join(process.cwd(), "src/server/render/fonts/Inter-Bold.woff"));
const photo = sharp({ create: { width: 800, height: 800, channels: 3, background: "#FDDFEA" } }).png().toBuffer();
const scene = sharp({ create: { width: 768, height: 1376, channels: 3, background: "#c9b8a6" } }).png().toBuffer();

async function setup(status = "ready") {
  const brand = await brandsRepo(db).insert({
    store_url: `https://gen-${crypto.randomUUID().slice(0, 8)}.example`,
    research_status: status,
    name: "Loopy Cases",
    colors: [{ hex: "#8FE8B3", role: "primary" }],
    fonts: { heading: "Exo2", body: "Roboto" },
  });
  created.push(brand.id);
  await productsRepo(db).upsertCatalog(
    brand.id,
    ["Lace Floral", "Ruby Ribbons", "Teal Wave"].map((title, i) => ({
      source: "shopify",
      external_id: `p${i}`,
      title,
      description: null,
      url: null,
      price: 42.99,
      compare_at_price: null,
      currency: "USD",
      available: true,
      image_urls: [`https://cdn.example/p${i}.jpg`],
    })),
  );
  const products = await productsRepo(db).listByBrand(brand.id);
  const session = await sessionsRepo(db).insert({ brand_id: brand.id });
  const campaign = await campaignsRepo(db).insertWithProducts({ brand_id: brand.id, session_id: session.id, name: "Holiday gifting", cta: "Shop now" }, products.map((p) => p.id));
  return { brand, campaign, products };
}

function fakeDeps(products: { id: string }[], overrides: Partial<GenerationDeps> = {}): GenerationDeps & { parts: VariantDataPart["data"][] } {
  const parts: VariantDataPart["data"][] = [];
  const copy: AdCopy = {
    ads: [
      { productId: products[0].id, angle: "a gift for her", headline: "Cozy season, in your hand", cta: "Shop now" },
      { productId: products[1].id, angle: "matches your outfit", headline: "Made to be seen", cta: "Shop now" },
      { productId: products[2].id, angle: "beach days", headline: "Your summer case", cta: "Shop now" },
      { productId: "not-a-campaign-product", angle: "everyday", headline: "Gift it", cta: "Shop now" },
    ],
  };
  return {
    db,
    writeCopy: async () => copy,
    generateImage: async () => ({ bytes: await scene, mediaType: "image/png", model: "fake-image-model" }),
    fetchPhoto: async () => photo,
    loadFonts: async () => ({ headline: { name: "Inter", data: bold, weight: 700 }, text: { name: "Inter", data: bold, weight: 700 } }),
    onVariant: (p) => parts.push(p),
    parts,
    ...overrides,
  };
}

describe("generateAds", () => {
  it("refuses before the brand kit is confirmed (16)", async () => {
    const { brand, campaign, products } = await setup("needs_confirmation");
    await expect(generateAds(brand.id, campaign.id, fakeDeps(products))).rejects.toBeInstanceOf(PreconditionError);
  });

  it("creates 4 ads and 4 variants that end draft, each with a 1080×1920 image in Storage (17)", async () => {
    const { brand, campaign, products } = await setup();
    const deps = fakeDeps(products);
    const result = await generateAds(brand.id, campaign.id, deps);
    expect(result).toMatchObject({ ads: 4, drafts: 4, failed: 0 });

    const board = await getBoard(brand.id, campaign.id, db);
    expect(board.ads).toHaveLength(4);
    // The copy named a product outside the campaign; it was replaced by a campaign product.
    expect(board.ads.every((a) => products.some((p) => p.id === a.productId))).toBe(true);
    for (const ad of board.ads) {
      expect(ad.variants).toHaveLength(1);
      expect(ad.variants[0]).toMatchObject({ status: "draft", version: 1, textMode: "code" });
    }
    const { data: row } = await db.from("ad_variants").select("image_path, scene_path").eq("id", board.ads[0].variants[0].id).single();
    const meta = await sharp(await storageClient(db).download("ads", row!.image_path!)).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1920]);
    expect(row!.scene_path).toMatch(/-scene\.png$/);

    // Stream parts: each variant reported as generating, then as draft (same id).
    const byVariant = Object.groupBy(deps.parts, (p) => p.id);
    expect(Object.keys(byVariant)).toHaveLength(4);
    for (const parts of Object.values(byVariant)) expect(parts!.map((p) => p.status)).toEqual(["generating", "draft"]);
  });

  it("a failed image leaves that variant failed with an error and the other 3 draft (18)", async () => {
    const { brand, campaign, products } = await setup();
    let call = 0;
    const deps = fakeDeps(products, {
      generateImage: async () => {
        if (++call === 2) throw new ExternalServiceError("gateway", "image_failed", "Image generation failed: timeout", true);
        return { bytes: await scene, mediaType: "image/png", model: "fake-image-model" };
      },
    });
    const result = await generateAds(brand.id, campaign.id, deps);
    expect(result).toMatchObject({ drafts: 3, failed: 1 });
    const statuses = (await getBoard(brand.id, campaign.id, db)).ads.map((a) => a.variants[0]);
    expect(statuses.filter((v) => v.status === "failed")).toEqual([expect.objectContaining({ error: "Image generation failed: timeout" })]);
    expect(statuses.filter((v) => v.status === "draft")).toHaveLength(3);
  });

  it("refuses while the campaign is already generating", async () => {
    const { brand, campaign, products } = await setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = fakeDeps(products, {
      generateImage: async () => {
        await gate;
        return { bytes: await scene, mediaType: "image/png", model: "fake-image-model" };
      },
    });
    const first = generateAds(brand.id, campaign.id, slow);
    await new Promise((r) => setTimeout(r, 300));
    await expect(generateAds(brand.id, campaign.id, fakeDeps(products))).rejects.toThrow(/Already generating/);
    release();
    await first;
    // The claim is released when the run ends, so the next run can start.
    expect((await campaignsRepo(db).getById(campaign.id)).generating_since).toBeNull();
  });

  it("releases the claim when a run fails before any row is written", async () => {
    const { brand, campaign, products } = await setup();
    const deps = fakeDeps(products, { loadFonts: async () => Promise.reject(new Error("fonts down")) });
    await expect(generateAds(brand.id, campaign.id, deps)).rejects.toThrow(/fonts down/);
    expect((await getBoard(brand.id, campaign.id, db)).ads).toHaveLength(0);
    expect((await campaignsRepo(db).getById(campaign.id)).generating_since).toBeNull();
  });

  it("returns the ads' board positions, and listAds names them the same way", async () => {
    const { brand, campaign, products } = await setup();
    expect((await generateAds(brand.id, campaign.id, fakeDeps(products))).positions).toEqual([1, 2, 3, 4]);
    const ads = await listAds(brand.id, campaign.id, db);
    expect(ads.map((a) => [a.position, a.headline, a.status])).toEqual([
      [1, "Cozy season, in your hand", "draft"],
      [2, "Made to be seen", "draft"],
      [3, "Your summer case", "draft"],
      [4, "Gift it", "draft"],
    ]);
  });
});

describe("retryVariant (Retry on a failed tile)", () => {
  it("runs a failed variant again in place, and refuses one that finished", async () => {
    const { brand, campaign, products } = await setup();
    const failing = fakeDeps(products, { generateImage: async () => Promise.reject(new ExternalServiceError("gateway", "image_failed", "Image generation failed: timeout", true)) });
    await generateAds(brand.id, campaign.id, failing);
    const [ad] = (await getBoard(brand.id, campaign.id, db)).ads;
    const failed = ad.variants[0];
    expect(failed.status).toBe("failed");

    const retried = await retryVariant(brand.id, failed.id, fakeDeps(products));
    expect(retried).toMatchObject({ id: failed.id, version: 1, status: "draft", error: null });
    expect(retried.imageUrl).toBeTruthy();
    await expect(retryVariant(brand.id, failed.id, fakeDeps(products))).rejects.toThrow(PreconditionError);
    expect((await getBoard(brand.id, campaign.id, db)).ads[0].variants).toHaveLength(1);
  });

  it("refuses a variant of another brand", async () => {
    const mine = await setup();
    const other = await setup();
    await generateAds(other.brand.id, other.campaign.id, fakeDeps(other.products, { generateImage: async () => Promise.reject(new Error("x")) }));
    const variant = (await getBoard(other.brand.id, other.campaign.id, db)).ads[0].variants[0];
    await expect(retryVariant(mine.brand.id, variant.id, fakeDeps(mine.products))).rejects.toThrow(/not found/);
  });
});
