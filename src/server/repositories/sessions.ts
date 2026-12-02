import "server-only";
import type { Tables, TablesInsert, TablesUpdate } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type SessionRow = Tables<"sessions">;
/** A sidebar row: the session plus its store's name and URL. */
export type SessionListRow = SessionRow & { brands: { name: string | null; store_url: string } | null };

// Sessions (Kai, 12-02): one chat each; a brand has any number, each with any number of campaigns.
export function sessionsRepo(db: Db = serverDb()) {
  return {
    async insert(values: TablesInsert<"sessions">): Promise<SessionRow> {
      return unwrap(await db.from("sessions").insert(values).select("*").single());
    },

    async getById(id: string): Promise<SessionRow> {
      const row = unwrapMaybe(await db.from("sessions").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Session ${id} not found`);
      return row;
    },

    /** Newest activity first; optionally one brand's sessions only (the sidebar's store filter). */
    async list(opts: { brandId?: string; limit?: number } = {}): Promise<SessionListRow[]> {
      let query = db.from("sessions").select("*, brands(name, store_url)");
      if (opts.brandId) query = query.eq("brand_id", opts.brandId);
      return unwrap(await query.order("updated_at", { ascending: false }).limit(opts.limit ?? 200)) as SessionListRow[];
    },

    async update(id: string, values: TablesUpdate<"sessions">): Promise<SessionRow> {
      return unwrap(await db.from("sessions").update(values).eq("id", id).select("*").single());
    },

    /** Moves the session to the top of the sidebar (any new message counts as activity). */
    async touch(id: string): Promise<void> {
      const { error } = await db.from("sessions").update({ updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },

    /** Deletes the session; its chat messages and campaigns (and their ads) go with it. */
    async delete(id: string): Promise<void> {
      const { error } = await db.from("sessions").delete().eq("id", id);
      if (error) throw error;
    },
  };
}
