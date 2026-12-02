// Test cases 13, 27 and 28 (Technical Design section 8).
import { afterAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { publishableClient, secretClient, seedAd, TABLES } from "./supabase";

const db = secretClient();
const createdBrands: string[] = [];

afterAll(async () => {
  if (createdBrands.length) await db.from("brands").delete().in("id", createdBrands);
});

describe("schema", () => {
  // 13: migrations applied cleanly; every table exists and is readable with the secret key
  it.each(TABLES)("table %s exists", async (table) => {
    const { error } = await db.from(table).select("*", { head: true, count: "exact" });
    expect(error).toBeNull();
  });

  it("has the ads and assets Storage buckets", async () => {
    const { data, error } = await db.storage.listBuckets();
    expect(error).toBeNull();
    const buckets = Object.fromEntries((data ?? []).map((b) => [b.id, b.public]));
    expect(buckets).toMatchObject({ ads: true, assets: false });
  });
});

describe("table privileges", () => {
  // A local `supabase start` grants service_role on every table by default, so test 13 passes even
  // when the migration forgets the grants; the hosted project doesn't (found 12-02). Check the SQL.
  it("the migrations grant the server's key on every table", () => {
    const dir = path.join(process.cwd(), "supabase/migrations");
    const sql = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
    expect(sql).toMatch(/grant select, insert, update, delete on all tables in schema public to service_role/i);
    expect(sql).toMatch(/alter default privileges in schema public grant select, insert, update, delete on tables to service_role/i);
  });
});

describe("sessions", () => {
  it("deleting a session deletes its chat messages and campaigns, not the brand", async () => {
    const { brandId, sessionId } = await seedAd(db);
    createdBrands.push(brandId);
    await db.from("chat_messages").insert({ id: `msg-${crypto.randomUUID()}`, session_id: sessionId, message: { role: "user", parts: [] } });
    await db.from("sessions").delete().eq("id", sessionId);
    const [messages, campaigns, brand] = await Promise.all([
      db.from("chat_messages").select("id").eq("session_id", sessionId),
      db.from("campaigns").select("id").eq("session_id", sessionId),
      db.from("brands").select("id").eq("id", brandId),
    ]);
    expect(messages.data).toHaveLength(0);
    expect(campaigns.data).toHaveLength(0);
    expect(brand.data).toHaveLength(1);
  });
});

describe("row-level security (27)", () => {
  it("the publishable key reads no rows, the secret key does", async () => {
    const { brandId } = await seedAd(db);
    createdBrands.push(brandId);
    const anon = publishableClient();
    for (const table of TABLES) {
      const { data } = await anon.from(table).select("*").limit(5);
      expect(data ?? [], `${table} should return no rows to the publishable key`).toHaveLength(0);
    }
    const { data } = await db.from("brands").select("id").eq("id", brandId);
    expect(data).toHaveLength(1);
  });

  it("the publishable key can't call approve_variant", async () => {
    const { error } = await publishableClient().rpc("approve_variant", { p_variant_id: crypto.randomUUID() });
    expect(error).not.toBeNull();
  });
});

describe("one approved variant per ad (28)", () => {
  it("concurrent approvals of different variants leave exactly one approved", async () => {
    const { brandId, adId } = await seedAd(db);
    createdBrands.push(brandId);
    const inserted = await db
      .from("ad_variants")
      .insert(
        [1, 2, 3].map((version) => ({ ad_id: adId, version, headline: "h", cta: "Shop now", status: "draft" })),
      )
      .select("id");
    expect(inserted.error).toBeNull();
    const ids = inserted.data!.map((r) => r.id as string);

    const results = await Promise.all(ids.map((id) => db.rpc("approve_variant", { p_variant_id: id })));
    for (const r of results) expect(r.error).toBeNull();

    const { data } = await db.from("ad_variants").select("id, status").eq("ad_id", adId);
    expect(data!.filter((v) => v.status === "approved")).toHaveLength(1);
  });

  it("approving v2 returns v1 to draft", async () => {
    const { brandId, adId } = await seedAd(db);
    createdBrands.push(brandId);
    const inserted = await db
      .from("ad_variants")
      .insert([
        { ad_id: adId, version: 1, headline: "h", cta: "Shop now", status: "draft" },
        { ad_id: adId, version: 2, headline: "h", cta: "Shop now", status: "draft" },
      ])
      .select("id, version");
    const v1 = inserted.data!.find((v) => v.version === 1)!.id;
    const v2 = inserted.data!.find((v) => v.version === 2)!.id;

    await db.rpc("approve_variant", { p_variant_id: v1 });
    await db.rpc("approve_variant", { p_variant_id: v2 });

    const { data } = await db.from("ad_variants").select("id, status").eq("ad_id", adId);
    const byId = Object.fromEntries(data!.map((v) => [v.id, v.status]));
    expect(byId[v1]).toBe("draft");
    expect(byId[v2]).toBe("approved");
  });

  it("the database itself rejects a second approved variant", async () => {
    const { brandId, adId } = await seedAd(db);
    createdBrands.push(brandId);
    const { error } = await db.from("ad_variants").insert([
      { ad_id: adId, version: 1, headline: "h", cta: "Shop now", status: "approved" },
      { ad_id: adId, version: 2, headline: "h", cta: "Shop now", status: "approved" },
    ]);
    expect(error?.code).toBe("23505");
  });
});
