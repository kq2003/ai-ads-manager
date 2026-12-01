import "server-only";
import type { Tables, TablesInsert } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type CampaignRow = Tables<"campaigns">;

export function campaignsRepo(db: Db = serverDb()) {
  return {
    /** Inserts the campaign and its campaign_products rows. */
    async insertWithProducts(values: TablesInsert<"campaigns">, productIds: string[]): Promise<CampaignRow> {
      const campaign = unwrap<CampaignRow>(await db.from("campaigns").insert(values).select("*").single());
      if (productIds.length) {
        unwrap(
          await db
            .from("campaign_products")
            .insert(productIds.map((product_id) => ({ campaign_id: campaign.id, product_id })))
            .select("campaign_id"),
        );
      }
      return campaign;
    },

    async getById(id: string): Promise<CampaignRow> {
      const row = unwrapMaybe(await db.from("campaigns").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Campaign ${id} not found`);
      return row;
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
