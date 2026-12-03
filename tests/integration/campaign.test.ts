// Test case 32 (Technical Design section 8) plus the campaign service's guards, against the local
// Supabase.
import { afterAll, describe, expect, it } from "vitest";
import type { Db } from "@/server/db";
import { PreconditionError, ValidationError } from "@/lib/errors";
import { CampaignInput, type CampaignInput as CampaignInputType } from "@/lib/campaign";
import { listCampaigns, saveCampaign } from "@/server/services/campaign";
import { productViews } from "@/server/services/research";
import { uploadAsset } from "@/server/services/brand";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { currentSession } from "@/server/services/chat";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

async function brandWithProducts(status = "ready", count = 8) {
  const brand = await brandsRepo(db).insert({ store_url: `https://camp-${crypto.randomUUID().slice(0, 8)}.example`, research_status: status });
  created.push(brand.id);
  await productsRepo(db).upsertCatalog(
    brand.id,
    Array.from({ length: count }, (_, i) => ({
      source: "shopify",
      external_id: `p${i}`,
      title: i === 0 ? "Lace Floral" : `Case ${i}`,
      description: null,
      url: null,
      price: 42.99,
      compare_at_price: i === 1 ? 50 : i === 2 ? 42.99 : null,
      currency: "USD",
      available: true,
      image_urls: [`https://cdn.example/p${i}.jpg`],
    })),
  );
  const products = await productsRepo(db).listByBrand(brand.id);
  return { brand, productIds: products.map((p) => p.id) };
}

const input = (productIds: string[], overrides: Partial<CampaignInputType> = {}) =>
  CampaignInput.parse({
    name: "Holiday gifting",
    goal: "gifts under $50",
    offer: "",
    cta: "Shop now",
    productIds,
    styleTemplate: "lifestyle",
    guideAssetId: null,
    guideStrength: null,
    ...overrides,
  });

describe("saveCampaign (32)", () => {
  it("creates the campaign with one campaign_products row per product; an empty offer is stored as null", async () => {
    const { brand, productIds } = await brandWithProducts();
    const session = await currentSession(brand.id, db);
    const campaign = await saveCampaign(brand.id, session.id, input(productIds.slice(0, 3)), db);
    expect(campaign.offer).toBeNull();
    expect((await campaignsRepo(db).productIds(campaign.id)).sort()).toEqual(productIds.slice(0, 3).sort());
    expect((await listCampaigns(brand.id, session.id, db)).map((c) => c.id)).toEqual([campaign.id]);
  });

  it("the same card saved twice (one after the other, or at once) gives one campaign (PR B review #4)", async () => {
    const { brand, productIds } = await brandWithProducts();
    const session = await currentSession(brand.id, db);
    const first = await saveCampaign(brand.id, session.id, input(productIds.slice(0, 2)), db, "call-card-1");
    const again = await saveCampaign(brand.id, session.id, input(productIds.slice(0, 2)), db, "call-card-1");
    expect(again.id).toBe(first.id);
    const [a, b] = await Promise.all([
      saveCampaign(brand.id, session.id, input(productIds.slice(0, 1)), db, "call-card-2"),
      saveCampaign(brand.id, session.id, input(productIds.slice(0, 1)), db, "call-card-2"),
    ]);
    expect(a.id).toBe(b.id);
    expect(await listCampaigns(brand.id, session.id, db)).toHaveLength(2);
  });

  it("refuses 0 or more than 6 products (zod at the API layer)", async () => {
    const { productIds } = await brandWithProducts();
    expect(CampaignInput.safeParse({ ...input(productIds.slice(0, 1)), productIds: [] }).success).toBe(false);
    expect(CampaignInput.safeParse({ ...input(productIds.slice(0, 1)), productIds: productIds.slice(0, 7) }).success).toBe(false);
  });

  it("refuses more than 6 products in the service too", async () => {
    const { brand, productIds } = await brandWithProducts();
    const values = { ...input(productIds.slice(0, 1)), productIds: productIds.slice(0, 7) };
    await expect(saveCampaign(brand.id, (await currentSession(brand.id, db)).id, values, db)).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses before the brand kit is confirmed", async () => {
    const { brand, productIds } = await brandWithProducts("needs_confirmation");
    await expect(saveCampaign(brand.id, (await currentSession(brand.id, db)).id, input(productIds.slice(0, 2)), db)).rejects.toBeInstanceOf(PreconditionError);
  });

  it("refuses another brand's products", async () => {
    const [mine, other] = await Promise.all([brandWithProducts(), brandWithProducts()]);
    await expect(saveCampaign(mine.brand.id, (await currentSession(mine.brand.id, db)).id, input([mine.productIds[0], other.productIds[0]]), db)).rejects.toThrow(/catalog/);
  });

  it("keeps a guide image with its strength (balanced when none given)", async () => {
    const { brand, productIds } = await brandWithProducts();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const guide = await uploadAsset(brand.id, "guide_image", { name: "mood.png", type: "image/png", bytes: png }, db);
    const campaign = await saveCampaign(brand.id, (await currentSession(brand.id, db)).id, input(productIds.slice(0, 1), { guideAssetId: guide.id }), db);
    expect(campaign.hasGuideImage).toBe(true);
    expect(campaign.guideStrength).toBe("balanced");
  });
});

describe("productViews (the product picker)", () => {
  it("searches by title, marks only real sales, and returns this brand's products by id", async () => {
    const [mine, other] = await Promise.all([brandWithProducts(), brandWithProducts()]);
    const found = await productViews(mine.brand.id, { q: "lace" }, db);
    expect(found.map((p) => p.title)).toEqual(["Lace Floral"]);
    const all = await productViews(mine.brand.id, {}, db);
    expect(all.filter((p) => p.onSale).map((p) => p.title)).toEqual(["Case 1"]);
    const byId = await productViews(mine.brand.id, { ids: [mine.productIds[0], other.productIds[0]] }, db);
    expect(byId).toHaveLength(1);
  });
});
