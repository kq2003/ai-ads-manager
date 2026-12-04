import "server-only";
import type { Json, Tables, TablesInsert } from "@/lib/database.types";
import { NotFoundError, PreconditionError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type AdRow = Tables<"ads">;
type VariantRow = Tables<"ad_variants">;

export function adsRepo(db: Db = serverDb()) {
  return {
    async insertMany(rows: TablesInsert<"ads">[]): Promise<AdRow[]> {
      return unwrap(await db.from("ads").insert(rows).select("*"));
    },

    /**
     * Inserts the ads and a first variant for each in one transaction (database function
     * insert_ads_with_variants), so no ad is left without a variant, which the board would show as
     * "Generating…" forever (review finding F2).
     */
    async insertWithVariants(
      rows: {
        // Only the fields insert_ads_with_variants reads.
        ad: Pick<TablesInsert<"ads">, "campaign_id" | "product_id" | "angle" | "headline" | "cta" | "position" | "scene">;
        variant: Pick<TablesInsert<"ad_variants">, "version" | "headline" | "cta" | "text_mode" | "prompt" | "model" | "status">;
      }[],
    ): Promise<{ ad: AdRow; variant: VariantRow }[]> {
      const { data, error } = await db.rpc("insert_ads_with_variants", { p_rows: rows as unknown as Json });
      if (error) {
        // Another server process just took these positions for the same campaign.
        if (error.code === "23505") throw new PreconditionError("Already generating these ads");
        throw new Error(`Database error: ${error.message}`);
      }
      return data as unknown as { ad: AdRow; variant: VariantRow }[];
    },

    /**
     * Claims the ad for one run: a single conditional update, so of two requests (two tool calls,
     * two tabs, two servers) only one gets the row back. A claim older than `staleAfterMs` counts as
     * abandoned (a run that died).
     */
    async claim(id: string, staleAfterMs: number): Promise<string | null> {
      const staleBefore = new Date(Date.now() - staleAfterMs).toISOString();
      const token = new Date().toISOString();
      const rows = unwrap(
        await db
          .from("ads")
          .update({ generating_since: token })
          .eq("id", id)
          .or(`generating_since.is.null,generating_since.lt.${staleBefore}`)
          .select("id"),
      );
      return rows.length === 1 ? token : null;
    },

    /** Clears this run's claim only: one taken over after it went stale stays with the new run. */
    async release(id: string, token: string): Promise<void> {
      unwrapMaybe(await db.from("ads").update({ generating_since: null }).eq("id", id).eq("generating_since", token));
    },

    async getById(id: string): Promise<AdRow> {
      const row = unwrapMaybe(await db.from("ads").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Ad ${id} not found`);
      return row;
    },

    async listByCampaign(campaignId: string): Promise<AdRow[]> {
      return unwrap(await db.from("ads").select("*").eq("campaign_id", campaignId).order("position"));
    },
  };
}
