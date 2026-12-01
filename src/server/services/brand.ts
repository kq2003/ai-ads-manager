import "server-only";
import { RateLimitError, ValidationError } from "@/lib/errors";
import { normalizeStoreUrl } from "@/lib/url";
import { LIMITS } from "../limits";
import { brandsRepo, type BrandRow } from "../repositories/brands";
import type { Db } from "../db";

// Brand service (Technical Design section 1.4): brands rows, the brand kit, research_status.

export type StartBrandResult = { brand: BrandRow; existed: boolean };

/**
 * Finds the brand for a pasted store URL, or creates it. Pasting a store that already exists opens it
 * (R4 #10) and doesn't count against the new-store limit; creating one does (R4 #9, test 34).
 */
export async function startBrand(
  input: string,
  opts: { db?: Db; limitPerHour?: number; now?: Date } = {},
): Promise<StartBrandResult> {
  let storeUrl: string;
  try {
    storeUrl = normalizeStoreUrl(input);
  } catch (error) {
    throw new ValidationError(`That doesn't look like a store URL: ${error instanceof Error ? error.message : input}`);
  }
  const brands = brandsRepo(opts.db);
  const existing = await brands.findByStoreUrl(storeUrl);
  if (existing) return { brand: existing, existed: true };

  const now = opts.now ?? new Date();
  const created = await brands.countCreatedSince(new Date(now.getTime() - 60 * 60 * 1000));
  if (created >= (opts.limitPerHour ?? LIMITS.newStoresPerHour)) {
    throw new RateLimitError("Too many new stores this hour; try again later or open an existing brand");
  }
  const brand = await brands.insert({ store_url: storeUrl, research_status: "researching" });
  return { brand, existed: false };
}

export async function listBrands(db?: Db): Promise<BrandRow[]> {
  return brandsRepo(db).list();
}

export async function getBrand(id: string, db?: Db): Promise<BrandRow> {
  return brandsRepo(db).getById(id);
}
