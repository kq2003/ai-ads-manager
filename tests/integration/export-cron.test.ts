// Export ("Download approved") and the keepalive cron route, against the local Supabase.
process.env.CRON_SECRET ??= "test-cron-secret";

import { afterAll, describe, expect, it } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";
import type { Db } from "@/server/db";
import { exportApproved, setVariantStatus } from "@/server/services/review";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { adsRepo } from "@/server/repositories/ads";
import { variantsRepo } from "@/server/repositories/variants";
import { storageClient } from "@/server/clients/storage";
import { GET as keepalive } from "@/app/api/cron/keepalive/route";
import { currentSession } from "@/server/services/chat";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

async function adWithVariants(n: number) {
  const brand = await brandsRepo(db).insert({ store_url: `https://exp-${crypto.randomUUID().slice(0, 8)}.example`, research_status: "ready" });
  created.push(brand.id);
  await productsRepo(db).upsertCatalog(brand.id, [
    { source: "shopify", external_id: "p1", title: "Lace Floral", description: null, url: null, price: 42, compare_at_price: null, currency: "USD", available: true, image_urls: ["https://cdn.example/p.jpg"] },
  ]);
  const [product] = await productsRepo(db).listByBrand(brand.id);
  const campaign = await campaignsRepo(db).insertWithProducts({ brand_id: brand.id, session_id: (await currentSession(brand.id, db)).id, name: "Holiday gifting" }, [product.id]);
  const [ad] = await adsRepo(db).insertMany([{ campaign_id: campaign.id, product_id: product.id, angle: "gift", headline: "Gift it", cta: "Shop now", position: 1 }]);
  const png = await sharp({ create: { width: 108, height: 192, channels: 3, background: "#8FE8B3" } }).png().toBuffer();
  const variants = [];
  for (let v = 1; v <= n; v++) {
    const path = `${brand.id}/${ad.id}/v${v}.png`;
    await storageClient(db).upload("ads", path, png, "image/png");
    variants.push(await variantsRepo(db).insert({ ad_id: ad.id, version: v, headline: "Gift it", cta: "Shop now", text_mode: "code", status: "draft", image_path: path }));
  }
  return { brand, campaign, variants };
}

describe("exportApproved", () => {
  it("returns null when nothing is approved", async () => {
    const { brand, campaign } = await adWithVariants(1);
    expect(await exportApproved(brand.id, campaign.id, db)).toBeNull();
  });

  it("zips only the approved variant (one per ad) as a PNG", async () => {
    const { brand, campaign, variants } = await adWithVariants(2);
    await setVariantStatus(brand.id, variants[0].id, "approved", db);
    await setVariantStatus(brand.id, variants[1].id, "approved", db);
    const result = await exportApproved(brand.id, campaign.id, db);
    expect(result?.count).toBe(1);
    const zip = await JSZip.loadAsync(result!.zip);
    const names = Object.keys(zip.files);
    expect(names).toEqual(["01_holiday-gifting_lace-floral_gift-it.png"]);
    const meta = await sharp(await zip.file(names[0])!.async("nodebuffer")).metadata();
    expect(meta.format).toBe("png");
  });

  it("exporting every campaign keeps one file per approved ad, even when two campaigns look the same", async () => {
    const { brand, campaign, variants } = await adWithVariants(1);
    await setVariantStatus(brand.id, variants[0].id, "approved", db);
    // A second "Holiday gifting" campaign whose Ad 1 has the same product and headline.
    const [product] = await productsRepo(db).listByBrand(brand.id);
    const twin = await campaignsRepo(db).insertWithProducts({ brand_id: brand.id, session_id: (await currentSession(brand.id, db)).id, name: campaign.name }, [product.id]);
    const [ad] = await adsRepo(db).insertMany([{ campaign_id: twin.id, product_id: product.id, angle: "gift", headline: "Gift it", cta: "Shop now", position: 1 }]);
    const path = `${brand.id}/${ad.id}/v1.png`;
    await storageClient(db).upload("ads", path, await sharp({ create: { width: 108, height: 192, channels: 3, background: "#FDDFEA" } }).png().toBuffer(), "image/png");
    const v = await variantsRepo(db).insert({ ad_id: ad.id, version: 1, headline: "Gift it", cta: "Shop now", text_mode: "code", status: "draft", image_path: path });
    await setVariantStatus(brand.id, v.id, "approved", db);
    const result = await exportApproved(brand.id, null, db);
    expect(result?.count).toBe(2);
    expect(Object.keys((await JSZip.loadAsync(result!.zip)).files)).toHaveLength(2);
  });
});

describe("GET /api/cron/keepalive", () => {
  it("refuses without the cron secret", async () => {
    const res = await keepalive(new Request("http://localhost/api/cron/keepalive"));
    expect(res.status).toBe(401);
  });

  it("runs one query with Vercel's Authorization header", async () => {
    const res = await keepalive(new Request("http://localhost/api/cron/keepalive", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});
