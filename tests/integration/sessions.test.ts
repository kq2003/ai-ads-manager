// Sessions (Kai, 12-02; gap PR C): a store has any number, each with its own chat and campaigns.
// Against the local Supabase.
import { afterAll, describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import type { Db } from "@/server/db";
import { NotFoundError, PreconditionError } from "@/lib/errors";
import { currentSession, deleteSession, listSessions, loadHistory, renameSession, saveMessages, startSession, titleSession } from "@/server/services/chat";
import { listCampaigns, saveCampaign } from "@/server/services/campaign";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { generateAds, type GenerationDeps } from "@/server/services/generation";
import { storageClient } from "@/server/clients/storage";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { sessionsRepo } from "@/server/repositories/sessions";
import { GET as sessionsRoute } from "@/app/api/sessions/route";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

async function store() {
  const brand = await brandsRepo(db).insert({ store_url: `https://sess-${crypto.randomUUID().slice(0, 8)}.example`, research_status: "ready", voice: "playful" });
  created.push(brand.id);
  await productsRepo(db).upsertCatalog(brand.id, [
    { source: "shopify", external_id: "p1", title: "Lace Floral", description: null, url: null, price: 42, compare_at_price: null, currency: "USD", available: true, image_urls: ["https://cdn.example/p.jpg"] },
  ]);
  const [product] = await productsRepo(db).listByBrand(brand.id);
  return { brand, product };
}

// Generation with the text and image models replaced by fakes (as in generation.test.ts).
const bold = readFileSync(path.join(process.cwd(), "src/server/render/fonts/Inter-Bold.woff"));
const fakeGeneration = (productId: string): GenerationDeps => ({
  db,
  limits: { perHour: 100_000, perDay: 100_000 },
  writeCopy: async () => ({ ads: [0, 1, 2, 3].map((i) => ({ productId, angle: `angle ${i}`, headline: "Gift it", cta: "Shop now" })) }),
  generateImage: async () => ({ bytes: await sharp({ create: { width: 768, height: 1376, channels: 3, background: "#c9b8a6" } }).png().toBuffer(), mediaType: "image/png", model: "fake" }),
  fetchPhoto: async () => sharp({ create: { width: 800, height: 800, channels: 3, background: "#FDDFEA" } }).png().toBuffer(),
  loadFonts: async () => ({ headline: { name: "Inter", data: bold, weight: 700 }, text: { name: "Inter", data: bold, weight: 700 } }),
});

const campaignInput = (productId: string) => ({ name: "Holiday gifting", goal: null, offer: null, cta: "Shop now", productIds: [productId], styleTemplate: "lifestyle" as const, guideAssetId: null, guideStrength: null });
const message = (text: string): UIMessage => ({ id: `msg-${crypto.randomUUID()}`, role: "user", parts: [{ type: "text", text }] });

describe("sessions", () => {
  it("two sessions of one store each keep only their own chat and campaigns (38, data)", async () => {
    const { brand, product } = await store();
    const first = await currentSession(brand.id, db);
    const second = await sessionsRepo(db).insert({ brand_id: brand.id });
    await saveMessages(first.id, [message("first chat")], db);
    await saveMessages(second.id, [message("second chat")], db);
    await saveCampaign(brand.id, first.id, campaignInput(product.id), db);

    expect((await loadHistory(first.id, db)).map((m) => (m.parts[0] as { text: string }).text)).toEqual(["first chat"]);
    expect((await loadHistory(second.id, db)).map((m) => (m.parts[0] as { text: string }).text)).toEqual(["second chat"]);
    const campaigns = await campaignsRepo(db).listByBrand(brand.id);
    expect(campaigns.map((c) => c.session_id)).toEqual([first.id]);
  });

  it("the brand page's session is the latest one, created when the store has none", async () => {
    const { brand } = await store();
    const made = await currentSession(brand.id, db);
    expect((await currentSession(brand.id, db)).id).toBe(made.id);
    const newer = await sessionsRepo(db).insert({ brand_id: brand.id });
    await saveMessages(newer.id, [message("hi")], db);
    expect((await currentSession(brand.id, db)).id).toBe(newer.id);
  });

  it("deleting a session removes its chat and campaigns, and keeps the brand kit, products and other sessions (37, data)", async () => {
    const { brand, product } = await store();
    const doomed = await currentSession(brand.id, db);
    const kept = await sessionsRepo(db).insert({ brand_id: brand.id });
    await saveMessages(doomed.id, [message("bye")], db);
    await saveCampaign(brand.id, doomed.id, campaignInput(product.id), db);

    await deleteSession(doomed.id, db);
    expect(await loadHistory(doomed.id, db)).toEqual([]);
    expect(await campaignsRepo(db).listByBrand(brand.id)).toEqual([]);
    expect((await brandsRepo(db).getById(brand.id)).voice).toBe("playful");
    expect(await productsRepo(db).countByBrand(brand.id)).toBe(1);
    expect((await listSessions(brand.id, db)).map((s) => s.id)).toEqual([kept.id]);
  });

  it("refuses a campaign in another store's session", async () => {
    const mine = await store();
    const other = await store();
    const theirs = await currentSession(other.brand.id, db);
    await expect(saveCampaign(mine.brand.id, theirs.id, campaignInput(mine.product.id), db)).rejects.toBeInstanceOf(PreconditionError);
  });

  it("the database refuses a campaign whose store and session disagree", async () => {
    const mine = await store();
    const other = await store();
    const theirs = await currentSession(other.brand.id, db);
    await expect(campaignsRepo(db).insertWithProducts({ brand_id: mine.brand.id, session_id: theirs.id, name: "x" }, [mine.product.id])).rejects.toThrow(/campaigns_session_brand_fkey/);
  });

  it("renaming a session that doesn't exist is not found", async () => {
    await expect(renameSession(crypto.randomUUID(), "x", db)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("rename survives a reload, and the sidebar route filters by store", async () => {
    const { brand } = await store();
    const session = await currentSession(brand.id, db);
    await renameSession(session.id, "  Holiday ads  ", db);
    const response = await sessionsRoute(new Request(`http://localhost/api/sessions?brand=${brand.id}`));
    const listed = await response.json();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: session.id, title: "Holiday ads", titleSetBy: "user", brandId: brand.id });
  });
});

describe("sessions in the flow (gap PR D1)", () => {
  it("a known store's URL starts a new session on the same brand; a new store creates a brand (36, data)", async () => {
    const { brand } = await store();
    const first = await currentSession(brand.id, db);
    const again = await startSession({ url: brand.store_url }, { db, limitPerHour: 10_000 });
    expect(again.brand.id).toBe(brand.id);
    expect(again.session.id).not.toBe(first.id);
    const byChip = await startSession({ brandId: brand.id }, { db });
    expect(byChip.session.brand_id).toBe(brand.id);
    const fresh = await startSession({ url: `https://fresh-${crypto.randomUUID().slice(0, 8)}.example` }, { db, limitPerHour: 10_000 });
    created.push(fresh.brand.id);
    expect(fresh.brand.id).not.toBe(brand.id);
  });

  it("the campaign switcher lists only this session's campaigns, and refuses another store's session (38)", async () => {
    const { brand, product } = await store();
    const a = await currentSession(brand.id, db);
    const b = await sessionsRepo(db).insert({ brand_id: brand.id });
    const inA = await saveCampaign(brand.id, a.id, campaignInput(product.id), db);
    expect((await listCampaigns(brand.id, a.id, db)).map((c) => c.id)).toEqual([inA.id]);
    expect(await listCampaigns(brand.id, b.id, db)).toEqual([]);
    const other = await store();
    await expect(listCampaigns(other.brand.id, a.id, db)).rejects.toBeInstanceOf(PreconditionError);
  });

  it("the model titles a new session after the first exchange, never over an existing title, and a title doesn't move it up the sidebar", async () => {
    const { brand } = await store();
    const older = await currentSession(brand.id, db);
    const newer = await sessionsRepo(db).insert({ brand_id: brand.id });
    await saveMessages(newer.id, [message("hi")], db);
    const exchange: UIMessage[] = [message("make holiday ads"), { id: `msg-${crypto.randomUUID()}`, role: "assistant", parts: [{ type: "text", text: "On it" }] }];
    expect(await titleSession(older.id, exchange, { db, write: async () => "\"Holiday gift ads.\"" })).toBe("Holiday gift ads");
    expect(await titleSession(older.id, exchange, { db, write: async () => "Something else" })).toBe("Holiday gift ads");
    await renameSession(older.id, "Renamed", db);
    expect((await listSessions(brand.id, db)).map((s) => s.id)).toEqual([newer.id, older.id]);
  });

  it("deleting a session also removes its ad images from Storage", async () => {
    const { brand, product } = await store();
    const session = await currentSession(brand.id, db);
    const campaign = await saveCampaign(brand.id, session.id, campaignInput(product.id), db);
    await generateAds(brand.id, campaign.id, fakeGeneration(product.id));
    const { data: rows } = await db.from("ad_variants").select("image_path, ads!inner(campaign_id)").eq("ads.campaign_id", campaign.id);
    const path = rows![0].image_path!;
    await storageClient(db).download("ads", path); // exists before

    await deleteSession(session.id, db);
    await expect(storageClient(db).download("ads", path)).rejects.toThrow();
  });
});
