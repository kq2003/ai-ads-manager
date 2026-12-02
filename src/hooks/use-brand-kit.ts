"use client";

import { useQuery } from "@tanstack/react-query";
import { brandKitCache } from "@/lib/brand-kit";

/** The brand and its brand kit (GET /api/brands/[id]); first paint comes from the server's prefetch. */
export function useBrandKit(brandId: string) {
  return useQuery(brandKitCache.options(brandId));
}
