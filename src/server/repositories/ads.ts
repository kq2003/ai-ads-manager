import "server-only";
import type { Tables, TablesInsert } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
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
     * Inserts the ads and a first variant for each. supabase-js has no transactions, so if the
     * variants insert fails the ads are deleted again: no ad is left without a variant, which the
     * board would show as "Generating…" forever (review finding F2).
     */
    async insertWithVariants(
      rows: TablesInsert<"ads">[],
      variantFor: (ad: AdRow, index: number) => Omit<TablesInsert<"ad_variants">, "ad_id">,
    ): Promise<{ ad: AdRow; variant: VariantRow }[]> {
      const inserted = unwrap(await db.from("ads").insert(rows).select("*"));
      const ads = rows.map((r) => inserted.find((a) => a.position === r.position)!);
      try {
        const variants = unwrap(await db.from("ad_variants").insert(ads.map((ad, i) => ({ ...variantFor(ad, i), ad_id: ad.id }))).select("*"));
        return ads.map((ad) => ({ ad, variant: variants.find((v) => v.ad_id === ad.id)! }));
      } catch (error) {
        await db.from("ads").delete().in("id", ads.map((a) => a.id));
        throw error;
      }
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
