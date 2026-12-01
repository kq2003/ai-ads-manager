import "server-only";
import type { Tables, TablesInsert } from "@/lib/database.types";
import { NotFoundError } from "@/lib/errors";
import { serverDb, type Db } from "../db";
import { unwrap, unwrapMaybe } from "./unwrap";

export type AssetRow = Tables<"assets">;

export function assetsRepo(db: Db = serverDb()) {
  return {
    async insert(values: TablesInsert<"assets">): Promise<AssetRow> {
      return unwrap(await db.from("assets").insert(values).select("*").single());
    },

    async getById(id: string): Promise<AssetRow> {
      const row = unwrapMaybe(await db.from("assets").select("*").eq("id", id).maybeSingle());
      if (!row) throw new NotFoundError(`Asset ${id} not found`);
      return row;
    },

    async listByBrand(brandId: string, kind?: AssetRow["kind"]): Promise<AssetRow[]> {
      let query = db.from("assets").select("*").eq("brand_id", brandId);
      if (kind) query = query.eq("kind", kind);
      return unwrap(await query.order("created_at", { ascending: false }));
    },
  };
}
