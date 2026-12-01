"use client";

import { useCallback, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { UIMessage } from "ai";
import { ChatPanel } from "./chat-panel";
import { Board } from "./board";

export type WorkspaceBrand = { id: string; storeUrl: string };

// Chat left, board right (Product & UX Design, step 2). The selected campaign lives in the URL
// (/brands/[id]?campaign=<id>), so a reload or a shared link opens the same campaign.

export function Workspace({ brand, initialMessages }: { brand: WorkspaceBrand; initialMessages: UIMessage[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const campaignId = searchParams.get("campaign");
  const ask = useRef<(text: string) => void>(() => {});

  const selectCampaign = useCallback(
    (id: string) => router.replace(`${pathname}?campaign=${id}`, { scroll: false }),
    [router, pathname],
  );
  const registerAsk = useCallback((fn: (text: string) => void) => {
    ask.current = fn;
  }, []);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[420px_1fr]">
      <ChatPanel brand={brand} initialMessages={initialMessages} onCampaignConfirmed={selectCampaign} registerAsk={registerAsk} />
      <Board brandId={brand.id} campaignId={campaignId} onSelectCampaign={selectCampaign} onAsk={(text) => ask.current(text)} />
    </div>
  );
}
