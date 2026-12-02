// The repository layer against a fresh local Supabase (PR 2's done-when), plus test cases 29 and 30.
import { afterAll, describe, expect, it } from "vitest";
import type { Db } from "@/server/db";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { adsRepo } from "@/server/repositories/ads";
import { variantsRepo } from "@/server/repositories/variants";
import { chatMessagesRepo } from "@/server/repositories/chatMessages";
import { sessionsRepo } from "@/server/repositories/sessions";
import type { CatalogProduct } from "@/server/clients/shopify";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const brands = brandsRepo(db);
const products = productsRepo(db);
const created: string[] = [];

afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

async function newBrand() {
  const brand = await brands.insert({ store_url: `https://repo-${crypto.randomUUID().slice(0, 8)}.example` });
  created.push(brand.id);
  return brand;
}

const product = (id: string, title: string): CatalogProduct => ({
  source: "shopify",
  external_id: id,
  title,
  description: null,
  url: `https://example.com/products/${id}`,
  price: 39.99,
  compare_at_price: null,
  currency: null,
  available: true,
  image_urls: ["https://cdn.shopify.com/a.jpg"],
});

describe("brands repository", () => {
  it("inserts, finds by store URL, updates and counts", async () => {
    const before = await brands.countCreatedSince(new Date(Date.now() - 60_000));
    const brand = await newBrand();
    expect((await brands.findByStoreUrl(brand.store_url))?.id).toBe(brand.id);
    const updated = await brands.update(brand.id, { voice: "playful, giftable", research_status: "needs_confirmation" });
    expect(updated.voice).toBe("playful, giftable");
    expect(await brands.countCreatedSince(new Date(Date.now() - 60_000))).toBeGreaterThan(before);
  });
});

describe("products repository (29)", () => {
  it("upserting the same catalog twice updates instead of duplicating, and refreshes synced_at", async () => {
    const brand = await newBrand();
    await products.upsertCatalog(brand.id, [product("1", "Lace Floral"), product("2", "Teal Wave")]);
    const first = await products.listByBrand(brand.id);
    await new Promise((r) => setTimeout(r, 20));
    await products.upsertCatalog(brand.id, [product("1", "Lace Floral (new)"), product("2", "Teal Wave")]);
    const second = await products.listByBrand(brand.id);
    expect(second).toHaveLength(2);
    expect(second.map((p) => p.title)).toContain("Lace Floral (new)");
    expect(new Date(second[0].synced_at).getTime()).toBeGreaterThan(new Date(first[0].synced_at).getTime());
    expect(await products.listByBrand(brand.id, { search: "teal" })).toHaveLength(1);
  });
});

describe("campaigns, ads and variants repositories", () => {
  it("links products to a campaign, creates ads and variants, and approves atomically", async () => {
    const brand = await newBrand();
    await products.upsertCatalog(brand.id, [product("1", "Lace Floral")]);
    const [p] = await products.listByBrand(brand.id);
    const session = await sessionsRepo(db).insert({ brand_id: brand.id });
    const campaign = await campaignsRepo(db).insertWithProducts({ brand_id: brand.id, session_id: session.id, name: "Holiday gifting" }, [p.id]);
    expect(await campaignsRepo(db).productIds(campaign.id)).toEqual([p.id]);

    const [ad] = await adsRepo(db).insertMany([
      { campaign_id: campaign.id, product_id: p.id, angle: "gift", headline: "Cozy season", cta: "Shop now" },
    ]);
    const variants = variantsRepo(db);
    const v1 = await variants.insert({ ad_id: ad.id, version: 1, headline: "Cozy season", cta: "Shop now", status: "draft" });
    const v2 = await variants.insert({ ad_id: ad.id, version: 2, headline: "Cozy season", cta: "Shop now", status: "draft" });
    expect(await variants.latestVersion(ad.id)).toBe(2);

    await variants.approve(v1.id);
    await variants.approve(v2.id);
    const statuses = Object.fromEntries((await variants.listByAds([ad.id])).map((v) => [v.id, v.status]));
    expect(statuses).toEqual({ [v1.id]: "draft", [v2.id]: "approved" });
  });
});

describe("chat messages repository (30)", () => {
  it("saving the same message id twice leaves one row with the newer content", async () => {
    const brand = await newBrand();
    const session = await sessionsRepo(db).insert({ brand_id: brand.id });
    const chat = chatMessagesRepo(db);
    const id = `msg_${crypto.randomUUID()}`;
    await chat.upsert(session.id, [{ id, message: { id, role: "assistant", parts: [{ type: "text", text: "v1" }] } }]);
    await chat.upsert(session.id, [{ id, message: { id, role: "assistant", parts: [{ type: "text", text: "v2" }] } }]);
    const rows = await chat.listBySession(session.id);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].message)).toContain("v2");
    expect(await chat.ownersOf([id])).toEqual([{ id, session_id: session.id }]);
  });
});

describe("sessions repository", () => {
  it("lists newest activity first, filters by brand, renames and deletes", async () => {
    const [a, b] = await Promise.all([newBrand(), newBrand()]);
    const s1 = await sessionsRepo(db).insert({ brand_id: a.id, title: "First" });
    const s2 = await sessionsRepo(db).insert({ brand_id: b.id, title: "Second" });
    await sessionsRepo(db).touch(s1.id);
    const mine = (await sessionsRepo(db).list()).filter((s) => [s1.id, s2.id].includes(s.id));
    expect(mine.map((s) => s.id)).toEqual([s1.id, s2.id]);
    expect(mine[0].brands?.store_url).toBe(a.store_url);
    expect((await sessionsRepo(db).list({ brandId: b.id })).map((s) => s.id)).toEqual([s2.id]);
    expect((await sessionsRepo(db).update(s2.id, { title: "Renamed", title_set_by: "user" })).title).toBe("Renamed");
    await sessionsRepo(db).delete(s2.id);
    await expect(sessionsRepo(db).getById(s2.id)).rejects.toThrow(/not found/);
  });
});

describe("generation claims", () => {
  it("only one of two claims on a campaign or an ad wins; a released or stale claim can be taken again", async () => {
    const brand = await newBrand();
    const session = await sessionsRepo(db).insert({ brand_id: brand.id });
    const campaign = await campaignsRepo(db).insertWithProducts({ brand_id: brand.id, session_id: session.id, name: "C" }, []);
    const results = await Promise.all([campaignsRepo(db).claimGeneration(campaign.id, 60_000), campaignsRepo(db).claimGeneration(campaign.id, 60_000)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await campaignsRepo(db).releaseGeneration(campaign.id);
    expect(await campaignsRepo(db).claimGeneration(campaign.id, 60_000)).toBe(true);
    expect(await campaignsRepo(db).claimGeneration(campaign.id, 0)).toBe(true); // older than 0 ms counts as stale
  });

  it("archives products not seen in the latest research, and lists only live ones", async () => {
    const brand = await newBrand();
    const product = (title: string, id: string) => ({ source: "shopify" as const, external_id: id, title, description: null, url: null, price: 1, compare_at_price: null, currency: null, available: true, image_urls: ["https://cdn.example/x.jpg"] });
    await productsRepo(db).upsertCatalog(brand.id, [product("Old", "1"), product("Kept", "2")]);
    await new Promise((r) => setTimeout(r, 20));
    const seenSince = new Date().toISOString();
    await productsRepo(db).upsertCatalog(brand.id, [product("Kept", "2")]);
    expect(await productsRepo(db).archiveNotSeenSince(brand.id, "shopify", seenSince)).toBe(1);
    expect((await productsRepo(db).listByBrand(brand.id)).map((p) => p.title)).toEqual(["Kept"]);
    expect(await productsRepo(db).countByBrand(brand.id)).toBe(1);
  });
});
