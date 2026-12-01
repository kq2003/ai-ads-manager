"use client";

import { useQuery } from "@tanstack/react-query";
import { productsCache } from "@/lib/campaign";

/** Catalog search (GET /api/brands/[id]/products): by title, or specific products by id. */
export function useProducts(brandId: string, query: { q?: string; ids?: string[] }) {
  return useQuery({ ...productsCache.options(brandId, query), placeholderData: (previous) => previous });
}
