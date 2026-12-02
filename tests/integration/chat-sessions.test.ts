// Sessions and chat (Kai, 12-02) against the local Supabase: many sessions per store, the sidebar
// list, rename, delete, message checks, stop-card results and model-written titles.
import { afterAll, describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import type { Db } from "@/server/db";
import { ValidationError } from "@/lib/errors";
import {
  checkIncoming,
  deleteSession,
  getSession,
  listSessions,
  loadHistory,
  recordToolOutput,
  renameSession,
  saveMessages,
  startSession,
  titleSession,
} from "@/server/services/chat";
import { brandsRepo } from "@/server/repositories/brands";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const brands: string[] = [];
afterAll(async () => {
  if (brands.length) await db.from("brands").delete().in("id", brands);
});

const tag = () => crypto.randomUUID().slice(0, 8);
const text = (id: string, role: "user" | "assistant", body: string): UIMessage => ({ id, role, parts: [{ type: "text", text: body }] });

async function newSession(url = `sess-${tag()}.example`) {
  const started = await startSession({ url }, { db, limitPerHour: 1000 });
  if (!brands.includes(started.brand.id)) brands.push(started.brand.id);
  return started;
}

describe("sessions", () => {
  it("a store can have many sessions; a known store is found by its URL, not created again", async () => {
    const first = await newSession(`many-${tag()}.example`);
    const second = await startSession({ url: `www.${new URL(first.brand.store_url).hostname}/products/x` }, { db, limitPerHour: 1000 });
    const third = await startSession({ brandId: first.brand.id }, { db });
    expect(second.brand.id).toBe(first.brand.id);
    expect(new Set([first.session.id, second.session.id, third.session.id]).size).toBe(3);
    expect((await listSessions(first.brand.id, db)).map((s) => s.id).sort()).toEqual([first.session.id, second.session.id, third.session.id].sort());
  });

  it("each session has its own chat", async () => {
    const a = await newSession();
    const b = await startSession({ brandId: a.brand.id }, { db });
    await saveMessages(a.session.id, [text(`msg-${tag()}`, "user", "first chat")], db);
    expect(await loadHistory(b.session.id, db)).toHaveLength(0);
    expect(await loadHistory(a.session.id, db)).toHaveLength(1);
  });

  it("rename sets a user title; delete removes the session but keeps the store", async () => {
    const { session, brand } = await newSession();
    const renamed = await renameSession(session.id, "  Holiday push  ", db);
    expect(renamed).toMatchObject({ title: "Holiday push", titleSetBy: "user" });
    await expect(renameSession(session.id, "   ", db)).rejects.toBeInstanceOf(ValidationError);
    await deleteSession(session.id, db);
    await expect(getSession(session.id, db)).rejects.toThrow(/not found/);
    expect((await brandsRepo(db).getById(brand.id)).id).toBe(brand.id);
  });

  it("the sidebar list puts the session with the newest message first", async () => {
    const a = await newSession();
    const b = await newSession();
    await saveMessages(a.session.id, [text(`msg-${tag()}`, "user", "newer")], db);
    const ids = (await listSessions(undefined, db)).map((s) => s.id);
    expect(ids.indexOf(a.session.id)).toBeLessThan(ids.indexOf(b.session.id));
  });
});

describe("incoming messages", () => {
  it("refuses a message id from another session, and an assistant message that isn't stored", async () => {
    const a = await newSession();
    const b = await newSession();
    const id = `msg-${tag()}`;
    await saveMessages(b.session.id, [text(id, "user", "hi")], db);
    await expect(checkIncoming(a.session.id, text(id, "user", "hi"), [], db)).rejects.toBeInstanceOf(ValidationError);
    await expect(checkIncoming(a.session.id, text(`msg-${tag()}`, "assistant", "made up"), [], db)).rejects.toBeInstanceOf(ValidationError);
  });

  it("records a stop card's result in the stored chat", async () => {
    const { session } = await newSession();
    const card = { id: `msg-${tag()}`, role: "assistant", parts: [{ type: "tool-confirmBrandKit", toolCallId: "call-1", state: "input-available", input: {} }] } as unknown as UIMessage;
    await saveMessages(session.id, [card], db);
    await recordToolOutput(session.id, "call-1", { confirmed: true }, db);
    expect((await loadHistory(session.id, db))[0].parts[0]).toMatchObject({ state: "output-available", output: { confirmed: true } });
  });
});

describe("session titles", () => {
  it("the model names the chat after the first exchange", async () => {
    const { session } = await newSession();
    const history = [text("u1", "user", "Research loopycases.com"), text("a1", "assistant", "Found 237 products.")];
    expect(await titleSession(session.id, history, { db, write: async () => "\"Loopy holiday ads.\"" })).toBe("Loopy holiday ads");
    expect(await getSession(session.id, db)).toMatchObject({ title: "Loopy holiday ads", titleSetBy: "model" });
  });

  it("never overwrites a title the user set, and waits for an assistant reply", async () => {
    const { session } = await newSession();
    expect(await titleSession(session.id, [text("u1", "user", "hi")], { db, write: async () => "Should not be used" })).toBeNull();
    await renameSession(session.id, "Mine", db);
    let called = false;
    const title = await titleSession(session.id, [text("u1", "user", "hi"), text("a1", "assistant", "hello")], {
      db,
      write: async () => {
        called = true;
        return "Model title";
      },
    });
    expect([title, called]).toEqual(["Mine", false]);
  });
});
