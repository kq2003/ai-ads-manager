import "server-only";
import type { Tables, TablesInsert } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type CampaignRow = Tables<"campaigns">;

export function campaignsRepo(db: Db = serverDb()) {
  return {
    /**
     * Inserts the campaign and its campaign_products rows. supabase-js has no transactions, so if the
     * second insert fails the campaign row is deleted again: no campaign is left without products.
     */
    async insertWithProducts(values: TablesInsert<"campaigns">, productIds: string[]): Promise<CampaignRow> {
      const campaign = unwrap<CampaignRow>(await db.from("campaigns").insert(values).select("*").single());
      if (productIds.length) {
        try {
          unwrap(
            await db
              .from("campaign_products")
              .insert(productIds.map((product_id) => ({ campaign_id: campaign.id, product_id })))
              .select("campaign_id"),
          );
        } catch (error) {
          await db.from("campaigns").delete().eq("id", campaign.id);
          throw error;
        }
      }
      return campaign;
    },

    /** Product ids for several campaigns in one query (the campaign switcher). */
    async productIdsFor(campaignIds: string[]): Promise<Map<string, string[]>> {
      const map = new Map<string, string[]>(campaignIds.map((id) => [id, []]));
      if (campaignIds.length === 0) return map;
      const rows = unwrap(await db.from("campaign_products").select("campaign_id, product_id").in("campaign_id", campaignIds));
      for (const r of rows) map.get(r.campaign_id)?.push(r.product_id);
      return map;
    },

    async getById(id: string): Promise<CampaignRow> {
      const row = unwrapMaybe(await db.from("campaigns").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Campaign ${id} not found`);
      return row;
    },

    async listBySession(sessionId: string): Promise<CampaignRow[]> {
      return unwrap(await db.from("campaigns").select("*").eq("session_id", sessionId).order("created_at", { ascending: false }));
    },

    async listByBrand(brandId: string): Promise<CampaignRow[]> {
      return unwrap(await db.from("campaigns").select("*").eq("brand_id", brandId).order("created_at", { ascending: false }));
    },

    async productIds(campaignId: string): Promise<string[]> {
      const rows = unwrap(await db.from("campaign_products").select("product_id").eq("campaign_id", campaignId));
      return rows.map((r) => r.product_id);
    },
  };
}
