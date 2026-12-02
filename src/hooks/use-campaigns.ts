"use client";

import { useQuery } from "@tanstack/react-query";
import { campaignsCache } from "@/lib/campaign";

/** This session's campaigns, newest first (GET /api/brands/[id]/campaigns?session=). */
export function useCampaigns(brandId: string, sessionId: string) {
  return useQuery(campaignsCache.options(brandId, sessionId));
}
