import "server-only";
import type { Tables, TablesInsert, TablesUpdate } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type BrandRow = Tables<"brands">;

export function brandsRepo(db: Db = serverDb()) {
  return {
    /**
     * Claims the store for one run: a single conditional update, so of two requests (two tool calls,
     * two tabs, two servers) only one gets the row back. A claim older than `staleAfterMs` counts as
     * abandoned (a run that died).
     */
    async claim(id: string, staleAfterMs: number): Promise<string | null> {
      const staleBefore = new Date(Date.now() - staleAfterMs).toISOString();
      const token = new Date().toISOString();
      const rows = unwrap(
        await db
          .from("brands")
          .update({ researching_since: token })
          .eq("id", id)
          .or(`researching_since.is.null,researching_since.lt.${staleBefore}`)
          .select("id"),
      );
      return rows.length === 1 ? token : null;
    },

    /** Clears this run's claim only: one taken over after it went stale stays with the new run. */
    async release(id: string, token: string): Promise<void> {
      unwrapMaybe(await db.from("brands").update({ researching_since: null }).eq("id", id).eq("researching_since", token));
    },

    async getById(id: string): Promise<BrandRow> {
      const row = unwrapMaybe(await db.from("brands").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Brand ${id} not found`);
      return row;
    },

    async findByStoreUrl(storeUrl: string): Promise<BrandRow | null> {
      return unwrapMaybe(await db.from("brands").select("*").eq("store_url", storeUrl).maybeSingle());
    },

    async list(): Promise<BrandRow[]> {
      return unwrap(await db.from("brands").select("*").order("updated_at", { ascending: false }));
    },

    async insert(values: TablesInsert<"brands">): Promise<BrandRow> {
      return unwrap(await db.from("brands").insert(values).select("*").single());
    },

    async update(id: string, values: TablesUpdate<"brands">): Promise<BrandRow> {
      return unwrap(await db.from("brands").update(values).eq("id", id).select("*").single());
    },

    /** How many brands exist (a head-only count: the keepalive's one cheap query). */
    async count(): Promise<number> {
      const { count, error } = await db.from("brands").select("id", { count: "exact", head: true });
      if (error) throw error;
      return count ?? 0;
    },

    /** How many brands were created since `since`; the research limit counts these (R4 #9). */
    async countCreatedSince(since: Date): Promise<number> {
      const { count, error } = await db
        .from("brands")
        .select("id", { count: "exact", head: true })
        .gte("created_at", since.toISOString());
      if (error) throw error;
      return count ?? 0;
    },
  };
}
