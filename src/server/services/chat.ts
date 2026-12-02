import "server-only";
import type { UIMessage } from "ai";
import type { Json } from "@/lib/database.types";
import { PreconditionError, ValidationError } from "@/lib/errors";
import type { SessionView } from "@/lib/sessions";
import { chatMessagesRepo } from "../repositories/chatMessages";
import { sessionsRepo, type SessionListRow, type SessionRow } from "../repositories/sessions";
import { brandsRepo } from "../repositories/brands";
import type { Db } from "../db";

// Chat service (Technical Design section 1.4): sessions and their chat messages. A session is one
// chat, ChatGPT-style; a brand has any number (Kai, 12-02). History is loaded for every request
// and saved as one row per message, upserted by the AI SDK message id.

function toView(row: SessionListRow | (SessionRow & { brands?: SessionListRow["brands"] })): SessionView {
  const storeUrl = row.brands?.store_url ?? "";
  return {
    id: row.id,
    brandId: row.brand_id,
    title: row.title,
    titleSetBy: (row.title_set_by as SessionView["titleSetBy"]) ?? null,
    brandName: row.brands?.name ?? (storeUrl ? new URL(storeUrl).hostname : ""),
    storeUrl,
    updatedAt: row.updated_at,
  };
}

/**
 * The brand's most recent session, created when it has none. The brand page uses it until the
 * sidebar lets the user pick a session (gap PR D).
 */
export async function currentSession(brandId: string, db?: Db): Promise<SessionRow> {
  const repo = sessionsRepo(db);
  const [latest] = await repo.list({ brandId, limit: 1 });
  if (latest) return repo.getById(latest.id);
  await brandsRepo(db).getById(brandId); // an unknown brand is a 404, not a new session
  return repo.insert({ brand_id: brandId });
}

/** A session id from the browser must belong to the brand the request names. */
export async function sessionOfBrand(sessionId: string, brandId: string, db?: Db): Promise<SessionRow> {
  const session = await sessionsRepo(db).getById(sessionId);
  if (session.brand_id !== brandId) throw new PreconditionError("That chat belongs to another store");
  return session;
}

export async function getSession(id: string, db?: Db): Promise<SessionView> {
  const row = await sessionsRepo(db).getById(id);
  const brand = await brandsRepo(db).getById(row.brand_id);
  return toView({ ...row, brands: { name: brand.name, store_url: brand.store_url } });
}

/** The sidebar: newest activity first, optionally one store's sessions. */
export async function listSessions(brandId?: string, db?: Db): Promise<SessionView[]> {
  return (await sessionsRepo(db).list({ brandId })).map(toView);
}

export async function renameSession(id: string, title: string, db?: Db): Promise<SessionView> {
  const clean = title.trim().slice(0, 80);
  if (!clean) throw new ValidationError("Give the chat a name");
  await sessionsRepo(db).getById(id); // an unknown session is a 404, not a database error
  await sessionsRepo(db).update(id, { title: clean, title_set_by: "user" });
  return getSession(id, db);
}

/** Deletes the session's chat, campaigns and ads; the store's brand kit and products stay. */
export async function deleteSession(id: string, db?: Db): Promise<void> {
  await sessionsRepo(db).getById(id);
  await sessionsRepo(db).delete(id);
}

export async function loadHistory(sessionId: string, db?: Db): Promise<UIMessage[]> {
  const rows = await chatMessagesRepo(db).listBySession(sessionId);
  return rows.map((r) => r.message as unknown as UIMessage);
}

export async function saveMessages(sessionId: string, messages: UIMessage[], db?: Db): Promise<void> {
  await chatMessagesRepo(db).upsert(
    sessionId,
    messages.map((m) => ({ id: m.id, message: m as unknown as Json })),
  );
  await sessionsRepo(db).touch(sessionId);
}

/**
 * Checks the one message the browser sends (review finding): its id must not belong to another
 * session's chat (ids are global keys, and the upsert would move that row), and an assistant
 * message is only accepted as a continuation of one already stored in this session (after a stop card).
 */
export async function checkIncoming(sessionId: string, incoming: UIMessage, history: UIMessage[], db?: Db): Promise<void> {
  const [owner] = await chatMessagesRepo(db).ownersOf([incoming.id]);
  if (owner && owner.session_id !== sessionId) throw new ValidationError("That message belongs to another chat");
  if (incoming.role === "assistant" && !history.some((m) => m.id === incoming.id)) {
    throw new ValidationError("Only a stored assistant message can be continued");
  }
}

/**
 * Saves a stop card's result on the server when the card's action runs (saveBrandKit,
 * saveCampaign), so a failed or lost continuation request can't leave the stored chat with an
 * unanswered tool call (which would show the card again and let it be saved twice).
 */
export async function recordToolOutput(sessionId: string, toolCallId: string, output: unknown, db?: Db): Promise<void> {
  const history = await loadHistory(sessionId, db);
  const message = history.find((m) => m.parts.some((p) => "toolCallId" in p && p.toolCallId === toolCallId));
  if (!message) return;
  const parts = message.parts.map((p) =>
    "toolCallId" in p && p.toolCallId === toolCallId && p.state === "input-available" ? { ...p, state: "output-available", output } : p,
  );
  await saveMessages(sessionId, [{ ...message, parts } as UIMessage], db);
}
