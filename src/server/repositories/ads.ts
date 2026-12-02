import "server-only";
import type { Tables, TablesInsert } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type AdRow = Tables<"ads">;

export function adsRepo(db: Db = serverDb()) {
  return {
    async insertMany(rows: TablesInsert<"ads">[]): Promise<AdRow[]> {
      return unwrap(await db.from("ads").insert(rows).select("*"));
    },

    async getById(id: string): Promise<AdRow> {
      const row = unwrapMaybe(await db.from("ads").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Ad ${id} not found`);
      return row;
    },

    /** Claims one ad for a regenerate run, like campaignsRepo.claimGeneration. */
    async claimGeneration(id: string, staleAfterMs: number): Promise<boolean> {
      const staleBefore = new Date(Date.now() - staleAfterMs).toISOString();
      const rows = unwrap(
        await db
          .from("ads")
          .update({ generating_since: new Date().toISOString() })
          .eq("id", id)
          .or(`generating_since.is.null,generating_since.lt.${staleBefore}`)
          .select("id"),
      );
      return rows.length === 1;
    },

    async releaseGeneration(id: string): Promise<void> {
      const { error } = await db.from("ads").update({ generating_since: null }).eq("id", id);
      if (error) throw error;
    },

    async listByCampaign(campaignId: string): Promise<AdRow[]> {
      return unwrap(await db.from("ads").select("*").eq("campaign_id", campaignId).order("created_at"));
    },
  };
}
