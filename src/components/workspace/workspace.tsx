"use client";

import { useCallback, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { UIMessage } from "ai";
import { ChatPanel } from "./chat-panel";
import { Board } from "./board";

export type WorkspaceBrand = { id: string; storeUrl: string; name: string | null; researchStatus: string; productCount: number };
export type WorkspaceSession = { id: string };
/** Sends a chat message on the board's behalf; says why when it can't (a card waiting, agent busy). */
export type AskFn = (text: string) => { sent: true } | { sent: false; reason: string };

// Chat left, board right (Product & UX Design, step 2). The selected campaign lives in the URL
// (/sessions/[id]?campaign=<id>), so a reload or a shared link opens the same campaign.

export function Workspace({ session, brand, initialMessages }: { session: WorkspaceSession; brand: WorkspaceBrand; initialMessages: UIMessage[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const campaignId = searchParams.get("campaign");
  const ask = useRef<AskFn>(() => ({ sent: false, reason: "The chat isn't ready yet." }));

  const selectCampaign = useCallback(
    (id: string) => router.replace(`${pathname}?campaign=${id}`, { scroll: false }),
    [router, pathname],
  );
  const registerAsk = useCallback((fn: AskFn) => {
    ask.current = fn;
  }, []);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[420px_1fr]">
      <ChatPanel session={session} brand={brand} initialMessages={initialMessages} onCampaignConfirmed={selectCampaign} registerAsk={registerAsk} />
      <Board brandId={brand.id} sessionId={session.id} campaignId={campaignId} onSelectCampaign={selectCampaign} onAsk={(text) => ask.current(text)} />
    </div>
  );
}
