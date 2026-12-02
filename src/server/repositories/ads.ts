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
        ad: Pick<TablesInsert<"ads">, "campaign_id" | "product_id" | "angle" | "headline" | "cta" | "position">;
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
