// Test cases 16, 17 and 18 (Technical Design section 8): generation against the local Supabase
// (database + Storage), with the text and image models replaced by fakes.
import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Db } from "@/server/db";
import { ExternalServiceError, PreconditionError, RateLimitError } from "@/lib/errors";
import type { AdCopy, SceneId, VariantDataPart } from "@/lib/ads";
import { SCENES } from "@/server/generation/playbooks";
import { editAds, editVariantText, generateAds, listAds, regenerateAds, regenerateVariant, retryVariant, retryVariants, type GenerationDeps } from "@/server/services/generation";
import { getBoard, reviewAds, setVariantStatus } from "@/server/services/review";
import { buildTools } from "@/server/agent/tools";
import { variantsRepo } from "@/server/repositories/variants";
import { brandsRepo } from "@/server/repositories/brands";
import { uploadAsset } from "@/server/services/brand";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { adsRepo } from "@/server/repositories/ads";
import { storageClient } from "@/server/clients/storage";
import { currentSession } from "@/server/services/chat";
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
  const campaign = await campaignsRepo(db).insertWithProducts({ brand_id: brand.id, session_id: (await currentSession(brand.id, db)).id, name: "Holiday gifting", cta: "Shop now" }, products.map((p) => p.id));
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
    // Other test runs create variants too; these tests check generation, not the app-wide limit.
    limits: { perHour: 100_000, perDay: 100_000 },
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

  it("numbers the ads 1–4 in the copy's order, the board returns them in that order every time, and a second run continues at 5 (F1)", async () => {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    const headlines = ["Cozy season, in your hand", "Made to be seen", "Your summer case", "Gift it"];
    for (let read = 0; read < 3; read++) {
      expect((await getBoard(brand.id, campaign.id, db)).ads.map((a) => a.headline)).toEqual(headlines);
    }
    expect((await adsRepo(db).listByCampaign(campaign.id)).map((a) => a.position)).toEqual([1, 2, 3, 4]);
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    expect((await adsRepo(db).listByCampaign(campaign.id)).map((a) => a.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("writes a run's ads and first variants in one transaction: if one variant fails, no ad is left (F2)", async () => {
    const { campaign, products } = await setup();
    const row = (position: number, version: number) => ({
      ad: { campaign_id: campaign.id, product_id: products[0].id, angle: "gift", headline: "Gift it", cta: "Shop now", position },
      variant: { version, headline: "Gift it", cta: "Shop now", status: "generating" },
    });
    // version 0 breaks the version >= 1 check on the second row, after the first row was written.
    await expect(adsRepo(db).insertWithVariants([row(1, 1), row(2, 0)])).rejects.toThrow(/Database error/);
    expect(await adsRepo(db).listByCampaign(campaign.id)).toEqual([]);
  });

  it("positions another server process already took are refused as already generating, not a database error", async () => {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    const taken = { campaign_id: campaign.id, product_id: products[0].id, angle: "gift", headline: "Gift it", cta: "Shop now", position: 4 };
    await expect(adsRepo(db).insertWithVariants([{ ad: taken, variant: { version: 1, headline: "Gift it", cta: "Shop now" } }])).rejects.toThrow(PreconditionError);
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

  it("two simultaneous runs for one campaign make exactly 4 ads, as from two server processes (41, claims)", async () => {
    const { brand, campaign, products } = await setup();
    // A second copy of the generation module, as a second server process would have: nothing in
    // memory is shared, only the database.
    vi.resetModules();
    const other = await import("@/server/services/generation");
    let copyCalls = 0;
    const counting = () => {
      const deps = fakeDeps(products);
      const write = deps.writeCopy;
      return { ...deps, writeCopy: async (args: Parameters<typeof write>[0]) => (copyCalls++, write(args)) };
    };
    const results = await Promise.allSettled([generateAds(brand.id, campaign.id, counting()), other.generateAds(brand.id, campaign.id, counting())]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    // The second is refused before it pays for a model call.
    expect(copyCalls).toBe(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.objectContaining({ name: "PreconditionError" }) });
    expect(await adsRepo(db).listByCampaign(campaign.id)).toHaveLength(4);
  });

  it("a run that fails releases its claim, so the next run can start", async () => {
    const { brand, campaign, products } = await setup();
    const broken = fakeDeps(products, {
      writeCopy: async () => {
        throw new ExternalServiceError("gateway", "copy_failed", "Writing the ads failed", true);
      },
    });
    await expect(generateAds(brand.id, campaign.id, broken)).rejects.toBeInstanceOf(ExternalServiceError);
    await expect(generateAds(brand.id, campaign.id, fakeDeps(products))).resolves.toMatchObject({ drafts: 4 });
  });

  it("Retry runs a failed ad again in place and refuses one that finished (41)", async () => {
    const { brand, campaign, products } = await setup();
    let call = 0;
    await generateAds(
      brand.id,
      campaign.id,
      fakeDeps(products, {
        generateImage: async () => {
          if (++call === 1) throw new ExternalServiceError("gateway", "image_failed", "Image generation failed: timeout", true);
          return { bytes: await scene, mediaType: "image/png", model: "fake-image-model" };
        },
      }),
    );
    const board = await getBoard(brand.id, campaign.id, db);
    const failed = board.ads.flatMap((a) => a.variants).find((v) => v.status === "failed")!;
    const done = await retryVariant(brand.id, failed.id, fakeDeps(products));
    expect(done).toMatchObject({ id: failed.id, status: "draft", version: 1, error: null });
    await expect(retryVariant(brand.id, done.id, fakeDeps(products))).rejects.toBeInstanceOf(PreconditionError);
  });

  it("a run that ends after its claim was taken over doesn't clear the new run's claim", async () => {
    const { campaign } = await setup();
    const repo = campaignsRepo(db);
    const old = await repo.claim(campaign.id, 60_000);
    expect(old).not.toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    const taken = await repo.claim(campaign.id, 1); // the old claim counts as abandoned after 1 ms
    expect(taken).not.toBeNull();
    await repo.release(campaign.id, old!);
    expect(await repo.claim(campaign.id, 60_000)).toBeNull(); // still held by the newer run
    await repo.release(campaign.id, taken!);
    expect(await repo.claim(campaign.id, 60_000)).not.toBeNull();
  });

  it("Retry failed (n) counts the whole batch against the limit before running any", async () => {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    const ids = (await getBoard(brand.id, campaign.id, db)).ads.map((a) => a.variants[0].id);
    await db.from("ad_variants").update({ status: "failed" }).in("id", ids);
    // Room for 1 more in the hour; the batch of 4 must be refused, not run 4 at once.
    const { count } = await db.from("ad_variants").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
    await expect(retryVariants(brand.id, ids, fakeDeps(products, { limits: { perHour: count! + 1, perDay: 100_000 } }))).rejects.toBeInstanceOf(RateLimitError);
  });

  it("Retry refuses a failed version that isn't the ad's newest", async () => {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    const [ad] = (await getBoard(brand.id, campaign.id, db)).ads;
    const v1 = ad.variants[0];
    await db.from("ad_variants").update({ status: "failed" }).eq("id", v1.id);
    await regenerateVariant(brand.id, v1.id, { feedback: "brighter" }, fakeDeps(products));
    await expect(retryVariant(brand.id, v1.id, fakeDeps(products))).rejects.toThrow(/newest/);
  });

  it("the generation limit refuses before any model call (12, service)", async () => {
    const { brand, campaign, products } = await setup();
    let copyCalls = 0;
    const deps = fakeDeps(products, {
      limits: { perHour: 0, perDay: 150 },
      writeCopy: async () => {
        copyCalls++;
        throw new Error("should not be called");
      },
    });
    await expect(generateAds(brand.id, campaign.id, deps)).rejects.toBeInstanceOf(RateLimitError);
    expect(copyCalls).toBe(0);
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
  });
});

describe("regenerateVariant, editVariantText and setVariantStatus", () => {
  async function generated() {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    const board = await getBoard(brand.id, campaign.id, db);
    return { brand, campaign, products, board };
  }

  it("regenerateVariant creates v2 linked to v1 with the feedback, and v1 is unchanged (19)", async () => {
    const { brand, campaign, products, board } = await generated();
    const v1 = board.ads[0].variants[0];
    const prompts: string[] = [];
    const deps = fakeDeps(products, {
      generateImage: async ({ prompt }) => {
        prompts.push(prompt);
        return { bytes: await scene, mediaType: "image/png", model: "fake-image-model" };
      },
    });
    const result = await regenerateVariant(brand.id, v1.id, { feedback: "warmer light, bigger case" }, deps);
    expect(result).toMatchObject({ version: 2, status: "draft" });
    const after = (await getBoard(brand.id, campaign.id, db)).ads.find((a) => a.id === board.ads[0].id)!;
    expect(after.variants.map((v) => v.version)).toEqual([1, 2]);
    expect(after.variants[1]).toMatchObject({ parentVariantId: v1.id, feedback: "warmer light, bigger case", status: "draft" });
    expect(after.variants[0]).toMatchObject({ id: v1.id, status: v1.status, imageUrl: v1.imageUrl });
    expect(prompts[0]).toContain("warmer light, bigger case");
    expect(prompts[0]).toContain("The product must stay exactly as it is in image 1");
  });

  it("editVariantText re-renders from scene_path and makes no image model call (20)", async () => {
    const { brand, products, board } = await generated();
    const v1 = board.ads[0].variants[0];
    let imageCalls = 0;
    const deps = fakeDeps(products, {
      generateImage: async () => {
        imageCalls++;
        throw new Error("should not be called");
      },
    });
    const updated = await editVariantText(brand.id, v1.id, { headline: "Gift the glow", cta: "Get yours" }, deps);
    expect(imageCalls).toBe(0);
    expect(updated).toMatchObject({ headline: "Gift the glow", cta: "Get yours", version: 1 });
    expect(updated.imageUrl).not.toBe(v1.imageUrl);
    const { data: row } = await db.from("ad_variants").select("image_path").eq("id", v1.id).single();
    const meta = await sharp(await storageClient(db).download("ads", row!.image_path!)).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1920]);
  });

  it("approving v2 returns v1 to draft; one approved variant per ad (10)", async () => {
    const { brand, products, board } = await generated();
    const v1 = board.ads[0].variants[0];
    await setVariantStatus(brand.id, v1.id, "approved", db);
    const { variantId: v2 } = await regenerateVariant(brand.id, v1.id, { feedback: "brighter" }, fakeDeps(products));
    const variants = await setVariantStatus(brand.id, v2, "approved", db);
    expect(variants.map((v) => [v.version, v.status])).toEqual([
      [1, "draft"],
      [2, "approved"],
    ]);
    const rejected = await setVariantStatus(brand.id, v2, "rejected", db);
    expect(rejected.find((v) => v.id === v2)?.status).toBe("rejected");
  });

  it("regenerateVariant sends a guide image the user uploaded as the second reference image", async () => {
    const { brand, products, board } = await generated();
    const guidePng = await sharp({ create: { width: 300, height: 500, channels: 3, background: "#203040" } }).png().toBuffer();
    const guide = await uploadAsset(brand.id, "guide_image", { name: "mood.png", type: "image/png", bytes: guidePng }, db);
    const calls: { images: number; prompt: string }[] = [];
    const deps = fakeDeps(products, {
      generateImage: async ({ images, prompt }) => {
        calls.push({ images: images.length, prompt });
        return { bytes: await scene, mediaType: "image/png", model: "fake-image-model" };
      },
    });
    await regenerateVariant(brand.id, board.ads[0].variants[0].id, { feedback: "moodier", guideAssetId: guide.id, guideStrength: "close" }, deps);
    expect(calls).toEqual([expect.objectContaining({ images: 2 })]);
    expect(calls[0].prompt).toContain("Image 2 is a layout reference");
    expect(calls[0].prompt).toContain("moodier");
  });

  it("refuses another brand's variant and feedback over 500 characters", async () => {
    const mine = await generated();
    const other = await generated();
    await expect(setVariantStatus(mine.brand.id, other.board.ads[0].variants[0].id, "approved", db)).rejects.toBeInstanceOf(PreconditionError);
    await expect(regenerateVariant(mine.brand.id, mine.board.ads[0].variants[0].id, { feedback: "x".repeat(501) }, fakeDeps(mine.products))).rejects.toThrow(/500/);
  });
});

describe("the agent's ad tools by board position (test 42, service; Gap PR J)", () => {
  async function generated() {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products));
    return { brand, campaign, products };
  }
  const newestOf = async (brandId: string, campaignId: string) =>
    (await getBoard(brandId, campaignId, db)).ads.map((a) => ({ position: a.position, newest: a.variants.at(-1)!, count: a.variants.length }));

  it("listAds and the board use ads.position, not the list index (PR E review #7)", async () => {
    const { brand, campaign } = await generated();
    const [first] = await adsRepo(db).listByCampaign(campaign.id);
    await db.from("ads").update({ position: 9 }).eq("id", first.id);
    expect((await listAds(brand.id, campaign.id, db)).map((a) => a.position)).toEqual([2, 3, 4, 9]);
    expect((await getBoard(brand.id, campaign.id, db)).ads.map((a) => a.position)).toEqual([2, 3, 4, 9]);
  });

  it("regenerateAds('all') makes one new version per ad from its newest, with the feedback, in one call", async () => {
    const { brand, campaign, products } = await generated();
    const before = await newestOf(brand.id, campaign.id);
    const deps = fakeDeps(products);
    const { results } = await regenerateAds(brand.id, campaign.id, "all", { feedback: "darker" }, deps);
    expect(results.map((r) => [r.position, r.ok, r.version])).toEqual([[1, true, 2], [2, true, 2], [3, true, 2], [4, true, 2]]);
    const after = await newestOf(brand.id, campaign.id);
    for (const [i, ad] of after.entries()) {
      expect(ad.count).toBe(before[i].count + 1);
      expect(ad.newest).toMatchObject({ parentVariantId: before[i].newest.id, feedback: "darker" });
    }
    // Each new version streamed to the board with its position.
    expect(new Set(deps.parts.map((p) => p.position))).toEqual(new Set([1, 2, 3, 4]));
  });

  it("an unknown position is refused, naming the ads the board has", async () => {
    const { brand, campaign, products } = await generated();
    await expect(regenerateAds(brand.id, campaign.id, [5], {}, fakeDeps(products))).rejects.toThrow("No ad 5 on the board; it has ads 1, 2, 3, 4");
  });

  it("regenerateAds checks the generation limit for the whole batch before any image call", async () => {
    const { brand, campaign, products } = await generated();
    const generateImage = vi.fn();
    const recent = await variantsRepo(db).countCreatedSince(new Date(Date.now() - 60 * 60 * 1000));
    const deps = fakeDeps(products, { generateImage, limits: { perHour: recent + 2, perDay: 100_000 } });
    await expect(regenerateAds(brand.id, campaign.id, "all", {}, deps)).rejects.toBeInstanceOf(RateLimitError);
    expect(generateImage).not.toHaveBeenCalled();
  });

  it("editAds changes ad 2's headline with no new version and no image call", async () => {
    const { brand, campaign, products } = await generated();
    const generateImage = vi.fn();
    const deps = fakeDeps(products, { generateImage });
    const { results } = await editAds(brand.id, campaign.id, [{ position: 2, headline: "Made for gifting" }], deps);
    expect(results).toEqual([expect.objectContaining({ position: 2, ok: true })]);
    const ad2 = (await newestOf(brand.id, campaign.id)).find((a) => a.position === 2)!;
    expect(ad2).toMatchObject({ count: 1, newest: { headline: "Made for gifting", cta: "Shop now" } });
    expect(generateImage).not.toHaveBeenCalled();
    expect(deps.parts.at(-1)).toMatchObject({ position: 2, headline: "Made for gifting" });
  });

  it("two edits of the same ad in one call keep both changes (PR J review #3)", async () => {
    const { brand, campaign, products } = await generated();
    const { results } = await editAds(brand.id, campaign.id, [{ position: 2, headline: "Summer glow" }, { position: 2, cta: "Get yours" }], fakeDeps(products));
    expect(results).toEqual([expect.objectContaining({ position: 2, ok: true })]);
    const ad2 = (await newestOf(brand.id, campaign.id)).find((a) => a.position === 2)!;
    expect(ad2.newest).toMatchObject({ headline: "Summer glow", cta: "Get yours" });
  });

  it("reviewAds approves ad 1's newest version and reports every variant of the ad", async () => {
    const { brand, campaign, products } = await generated();
    await regenerateAds(brand.id, campaign.id, [1], {}, fakeDeps(products));
    const parts: VariantDataPart["data"][] = [];
    const { results } = await reviewAds(brand.id, campaign.id, [1], "approved", { db, onVariant: (p) => parts.push(p) });
    expect(results).toEqual([expect.objectContaining({ position: 1, ok: true, version: 2 })]);
    const ad1 = (await getBoard(brand.id, campaign.id, db)).ads.find((a) => a.position === 1)!;
    expect(ad1.variants.map((v) => v.status)).toEqual(["draft", "approved"]);
    expect(parts.map((p) => p.version)).toEqual([1, 2]);
  });

  it("edit and approve refuse an ad whose newest version didn't finish, per position", async () => {
    const { brand, campaign, products } = await generated();
    const ad3 = (await newestOf(brand.id, campaign.id)).find((a) => a.position === 3)!;
    // As a timed-out image leaves it: failed, no scene, no image.
    await variantsRepo(db).update(ad3.newest.id, { status: "failed", error: "timeout", scene_path: null, image_path: null });
    const reviewed = await reviewAds(brand.id, campaign.id, [1, 3], "approved", { db });
    expect(reviewed.results.map((r) => [r.position, r.ok])).toEqual([[1, true], [3, false]]);
    expect(reviewed.results[1].error).toBe("Only a finished image can be approved or rejected");
    const edited = await editAds(brand.id, campaign.id, [{ position: 3, cta: "Get yours" }], fakeDeps(products));
    expect(edited.results[0]).toMatchObject({ ok: false });
  });

  it("the tools refuse a campaign from another chat: generateAds, regenerateVariant and listAds (PR C review #5)", async () => {
    const { brand, campaign } = await generated();
    const other = crypto.randomUUID();
    const tools = buildTools({ brandId: brand.id, sessionId: other, campaignId: campaign.id });
    const opts = { toolCallId: "t", messages: [], context: {} } as never;
    const variantId = (await newestOf(brand.id, campaign.id))[0].newest.id;
    for (const output of [
      await tools.listAds.execute!({}, opts),
      await tools.generateAds.execute!({ campaignId: campaign.id }, opts),
      await tools.regenerateVariant.execute!({ variantId }, opts),
    ]) {
      expect(output).toMatchObject({ ok: false, message: "That campaign is in another chat" });
    }
  });
});

describe("scene recipes (ad quality Q2)", () => {
  const capture = (prompts: string[]) => async ({ prompt }: { prompt: string }) => {
    prompts.push(prompt);
    return { bytes: await scene, mediaType: "image/png", model: "fake-image-model" };
  };
  const withScenes = (products: { id: string }[], scenes: string[]): Partial<GenerationDeps> => ({
    writeCopy: async () => ({
      ads: scenes.map((s, i) => ({ productId: products[i % products.length].id, scene: s as SceneId, angle: `angle ${i}`, headline: "Gift it", cta: "Shop now" })),
    }),
  });

  it("stores each ad's recipe and puts that recipe's scene line in its image prompt", async () => {
    const { brand, campaign, products } = await setup();
    const prompts: string[] = [];
    await generateAds(brand.id, campaign.id, fakeDeps(products, { ...withScenes(products, ["in-hand", "flat-lay", "in-room", "worn-close-up"]), generateImage: capture(prompts) }));
    const ads = await adsRepo(db).listByCampaign(campaign.id);
    expect(ads.map((a) => a.scene)).toEqual(["in-hand", "flat-lay", "in-room", "worn-close-up"]);
    const variants = await variantsRepo(db).listByAds(ads.map((a) => a.id));
    for (const a of ads) {
      const stored = variants.find((v) => v.ad_id === a.id)!.prompt!;
      expect(stored).toContain(SCENES[a.scene as SceneId].scene(a.angle));
    }
    expect(prompts).toHaveLength(4);
  });

  it("an unknown recipe id from the model is stored as none and gets the Lifestyle scene line (Q2 review #1)", async () => {
    const { brand, campaign, products } = await setup();
    const prompts: string[] = [];
    await generateAds(brand.id, campaign.id, fakeDeps(products, { ...withScenes(products, ["beach-party", "in-hand", "in-hand", "in-hand"]), generateImage: capture(prompts) }));
    const ads = await adsRepo(db).listByCampaign(campaign.id);
    expect(ads.map((a) => a.scene)).toEqual([null, "in-hand", "in-hand", "in-hand"]);
    const variants = await variantsRepo(db).listByAds([ads[0].id]);
    expect(variants[0].prompt).toContain(`Scene: the product in use in a real-life setting that fits this idea: ${ads[0].angle}.`);
  });

  it("regenerate keeps the ad's recipe, and an ad made before Q2 (no recipe) gets the Lifestyle scene line", async () => {
    const { brand, campaign, products } = await setup();
    await generateAds(brand.id, campaign.id, fakeDeps(products, withScenes(products, ["in-hand", "on-surface", "on-surface", "on-surface"])));
    const [first, second] = await adsRepo(db).listByCampaign(campaign.id);
    await db.from("ads").update({ scene: null }).eq("id", second.id);
    const prompts: string[] = [];
    const deps = fakeDeps(products, { generateImage: capture(prompts) });
    const v1 = (id: string) => variantsRepo(db).listByAds([id]).then((vs) => vs[0].id);
    await regenerateVariant(brand.id, await v1(first.id), { feedback: "warmer light" }, deps);
    await regenerateVariant(brand.id, await v1(second.id), { feedback: "warmer light" }, deps);
    expect(prompts[0]).toContain(SCENES["in-hand"].scene(first.angle));
    expect(prompts[1]).toContain(`Scene: the product in use in a real-life setting that fits this idea: ${second.angle}.`);
    for (const p of prompts) expect(p).toContain("warmer light");
  });
});
