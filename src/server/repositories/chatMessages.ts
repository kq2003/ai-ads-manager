import "server-only";
import type { Json } from "@/lib/database.types";
import { serverDb, type Db } from "../db";
import { unwrap } from "./unwrap";

// One row per AI SDK message, in a session; the row id is the message's own id, so saving is an
// upsert and a message continued after a stop card updates its row instead of adding a second one
// (test 30).
export function chatMessagesRepo(db: Db = serverDb()) {
  return {
    async listBySession(sessionId: string): Promise<{ id: string; message: Json }[]> {
      return unwrap(
        await db.from("chat_messages").select("id, message").eq("session_id", sessionId).order("created_at").order("id"),
      );
    },

    /** Which session each of these message ids belongs to (ids are global primary keys). */
    async ownersOf(ids: string[]): Promise<{ id: string; session_id: string }[]> {
      if (ids.length === 0) return [];
      return unwrap(await db.from("chat_messages").select("id, session_id").in("id", ids));
    },

    async upsert(sessionId: string, messages: { id: string; message: Json }[]): Promise<void> {
      if (messages.length === 0) return;
      unwrap(
        await db
          .from("chat_messages")
          .upsert(messages.map((m) => ({ id: m.id, session_id: sessionId, message: m.message as NonNullable<Json> })), { onConflict: "id" })
          .select("id"),
      );
    },
  };
}
