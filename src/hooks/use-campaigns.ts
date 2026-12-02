"use client";

import { useQuery } from "@tanstack/react-query";
import { campaignsCache } from "@/lib/campaign";

/** The brand's campaigns, newest first (GET /api/brands/[id]/campaigns). */
export function useCampaigns(brandId: string) {
  return useQuery(campaignsCache.options(brandId));
}
