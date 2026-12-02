import "server-only";
import type { Tables } from "@/lib/database.types";
import type { CatalogProduct } from "../clients/shopify";
import { serverDb, type Db } from "../db";
import { unwrap } from "./unwrap";

export type ProductRow = Tables<"products">;

const CHUNK = 200;

export function productsRepo(db: Db = serverDb()) {
  return {
    /**
     * Saves a store's catalog. Keyed by (brand_id, source, external_id), so researching the same
     * store again updates rows instead of duplicating them, and refreshes synced_at (test 29).
     */
    async upsertCatalog(brandId: string, products: CatalogProduct[]): Promise<number> {
      const syncedAt = new Date().toISOString();
      let saved = 0;
      for (let i = 0; i < products.length; i += CHUNK) {
        // A product seen again is no longer archived.
        const rows = products.slice(i, i + CHUNK).map((p) => ({ ...p, brand_id: brandId, synced_at: syncedAt, archived_at: null }));
        const data = unwrap(
          await db.from("products").upsert(rows, { onConflict: "brand_id,source,external_id" }).select("id"),
        );
        saved += data.length;
      }
      return saved;
    },

    /** The live catalog (archived products left out), in-stock first. */
    async listByBrand(brandId: string, opts: { search?: string; limit?: number } = {}): Promise<ProductRow[]> {
      let query = db.from("products").select("*").eq("brand_id", brandId).is("archived_at", null);
      if (opts.search) query = query.ilike("title", `%${opts.search.replace(/[%_]/g, "")}%`);
      // In-stock first: some stores mark most of their feed unavailable (Mejuri: 8 of 235).
      return unwrap(await query.order("available", { ascending: false }).order("title").limit(opts.limit ?? 50));
    },

    /**
     * After a re-research of one source: archive this brand's products from that source that weren't
     * seen since `seenSince`. Never deleted, because ads reference them (delete cascades to ads).
     */
    async archiveNotSeenSince(brandId: string, source: CatalogProduct["source"], seenSince: string): Promise<number> {
      const rows = unwrap(
        await db
          .from("products")
          .update({ archived_at: new Date().toISOString() })
          .eq("brand_id", brandId)
          .eq("source", source)
          .is("archived_at", null)
          .lt("synced_at", seenSince)
          .select("id"),
      );
      return rows.length;
    },

    async countByBrand(brandId: string): Promise<number> {
      const { count, error } = await db.from("products").select("id", { count: "exact", head: true }).eq("brand_id", brandId).is("archived_at", null);
      if (error) throw error;
      return count ?? 0;
    },

    async getByIds(ids: string[]): Promise<ProductRow[]> {
      if (ids.length === 0) return [];
      return unwrap(await db.from("products").select("*").in("id", ids));
    },
  };
}
