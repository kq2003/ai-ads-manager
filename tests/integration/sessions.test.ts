// Sessions (Kai, 12-02; gap PR C): a store has any number, each with its own chat and campaigns.
// Against the local Supabase.
import { afterAll, describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import type { Db } from "@/server/db";
import { NotFoundError, PreconditionError } from "@/lib/errors";
import { currentSession, deleteSession, listSessions, loadHistory, renameSession, saveMessages } from "@/server/services/chat";
import { saveCampaign } from "@/server/services/campaign";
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
