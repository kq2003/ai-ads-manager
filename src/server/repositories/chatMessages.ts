import "server-only";
import type { Json } from "@/lib/database.types";
import { serverDb, type Db } from "../db";
import { unwrap } from "./unwrap";

// One row per AI SDK message; the row id is the message's own id, so saving is an upsert and a
// message continued after a stop card updates its row instead of adding a second one (test 30).
export function chatMessagesRepo(db: Db = serverDb()) {
  return {
    async listByBrand(brandId: string): Promise<{ id: string; message: Json }[]> {
      return unwrap(
        await db.from("chat_messages").select("id, message").eq("brand_id", brandId).order("created_at").order("id"),
      );
    },

    /** Which brand each of these message ids belongs to (ids are global primary keys). */
    async ownersOf(ids: string[]): Promise<{ id: string; brand_id: string }[]> {
      if (ids.length === 0) return [];
      return unwrap(await db.from("chat_messages").select("id, brand_id").in("id", ids));
    },

    async upsert(brandId: string, messages: { id: string; message: Json }[]): Promise<void> {
      if (messages.length === 0) return;
      unwrap(
        await db
          .from("chat_messages")
          .upsert(messages.map((m) => ({ id: m.id, brand_id: brandId, message: m.message as NonNullable<Json> })), { onConflict: "id" })
          .select("id"),
      );
    },
  };
}
