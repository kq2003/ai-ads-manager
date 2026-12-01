import "server-only";
import type { Tables, TablesInsert, TablesUpdate } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type VariantRow = Tables<"ad_variants">;

export function variantsRepo(db: Db = serverDb()) {
  return {
    async insert(values: TablesInsert<"ad_variants">): Promise<VariantRow> {
      return unwrap(await db.from("ad_variants").insert(values).select("*").single());
    },

    async update(id: string, values: TablesUpdate<"ad_variants">): Promise<VariantRow> {
      return unwrap(await db.from("ad_variants").update(values).eq("id", id).select("*").single());
    },

    async getById(id: string): Promise<VariantRow> {
      const row = unwrapMaybe(await db.from("ad_variants").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Variant ${id} not found`);
      return row;
    },

    async listByAds(adIds: string[]): Promise<VariantRow[]> {
      if (adIds.length === 0) return [];
      return unwrap(await db.from("ad_variants").select("*").in("ad_id", adIds).order("version"));
    },

    async latestVersion(adId: string): Promise<number> {
      const rows = unwrap(
        await db.from("ad_variants").select("version").eq("ad_id", adId).order("version", { ascending: false }).limit(1),
      );
      return rows[0]?.version ?? 0;
    },

    /** Variants created since `since`; the generation limit counts these. */
    async countCreatedSince(since: Date): Promise<number> {
      const { count, error } = await db
        .from("ad_variants")
        .select("id", { count: "exact", head: true })
        .gte("created_at", since.toISOString());
      if (error) throw error;
      return count ?? 0;
    },

    /** Approves one variant and un-approves the ad's previous winner, atomically (approve_variant). */
    async approve(id: string): Promise<void> {
      const { error } = await db.rpc("approve_variant", { p_variant_id: id });
      if (error) {
        if (error.code === "P0002") throw new NotFoundError(`Variant ${id} not found`);
        throw new Error(`Database error: ${error.message}`);
      }
    },
  };
}
