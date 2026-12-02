"use client";

import { useQuery } from "@tanstack/react-query";
import { boardCache } from "@/lib/ads";

/** A campaign's ads and variants (GET /api/brands/[id]/board); data-variant parts update it live. */
export function useBoard(brandId: string, campaignId: string | null) {
  return useQuery({ ...boardCache.options(brandId, campaignId ?? ""), enabled: !!campaignId });
}
