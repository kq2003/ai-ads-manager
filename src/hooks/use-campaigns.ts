"use client";

import { useQuery } from "@tanstack/react-query";
import { campaignsCache } from "@/lib/campaign";

/** A session's campaigns, newest first (GET /api/sessions/[id]/campaigns). */
export function useCampaigns(sessionId: string) {
  return useQuery(campaignsCache.options(sessionId));
}
