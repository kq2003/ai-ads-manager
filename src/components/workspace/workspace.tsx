"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { UIMessage } from "ai";
import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import { useBrandKit } from "@/hooks/use-brand-kit";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ChatPanel } from "./chat-panel";
import { Board } from "./board";

export type WorkspaceBrand = { id: string; storeUrl: string };

export type WorkspaceSession = { id: string; title: string | null };
/** Sends a chat message on the board's behalf; says why when it can't (a card waiting, agent busy). */
export type AskFn = (text: string) => { sent: true } | { sent: false; reason: string };

// A session (Kai, 12-02), like Claude's artifacts panel: the chat is centered; the board opens as a
// right-hand panel once there's something to show (research saved the brand kit or products). The
// edge between them is a drag handle; the panel's width is remembered in this browser.

const WIDTH_KEY = "board-panel-width";
const MIN_PANEL = 360;
const MIN_CHAT = 340;

function savedWidth(): number | null {
  try {
    const value = Number(window.localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

// The remembered width, read without an effect; the server and first paint use the default.
const noSubscribe = () => () => {};
function useSavedWidth(): number | null {
  return useSyncExternalStore(noSubscribe, savedWidth, () => null);
}

export function Workspace({
  session,
  brand,
  initialMessages,
}: {
  session: WorkspaceSession;
  brand: WorkspaceBrand;
  initialMessages: UIMessage[];
}) {
  const { data: kit } = useBrandKit(brand.id);
  // The selected campaign lives in the URL (?campaign=<id>), so a reload or a shared link opens it.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const campaignId = searchParams.get("campaign");
  const ask = useRef<AskFn>(() => ({ sent: false, reason: "The chat isn't ready yet." }));
  const selectCampaign = useCallback((id: string) => router.replace(`${pathname}?campaign=${id}`, { scroll: false }), [router, pathname]);
  const registerAsk = useCallback((fn: AskFn) => {
    ask.current = fn;
  }, []);
  const hasContent = !!kit && (kit.researchStatus !== "researching" || kit.productCount > 0);
  const [panelOpen, setPanelOpen] = useState<boolean | null>(null); // null: follow hasContent
  const open = panelOpen ?? hasContent;

  const container = useRef<HTMLDivElement>(null);
  const saved = useSavedWidth();
  const [dragged, setWidth] = useState<number | null>(null);
  const width = dragged ?? saved;

  const clamp = (value: number) => {
    const box = container.current?.getBoundingClientRect();
    return box ? Math.min(Math.max(value, MIN_PANEL), Math.max(MIN_PANEL, box.width - MIN_CHAT)) : value;
  };

  const remember = (value: number) => {
    try {
      window.localStorage.setItem(WIDTH_KEY, String(Math.round(value)));
    } catch {
      // storage unavailable: the width just isn't remembered
    }
  };

  const startDrag = useCallback((event: React.PointerEvent) => {
    event.preventDefault();
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    let last: number | null = null;
    const move = (e: PointerEvent) => {
      last = Math.min(Math.max(box.right - e.clientX, MIN_PANEL), Math.max(MIN_PANEL, box.width - MIN_CHAT));
      setWidth(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (last) remember(last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  const nudge = (delta: number) => {
    const box = container.current?.getBoundingClientRect();
    const next = clamp((width ?? (box ? box.width * 0.55 : 600)) + delta);
    setWidth(next);
    remember(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger />
        <h1 className="min-w-0 flex-1 truncate font-medium text-sm">
          {session.title ?? `New chat · ${kit?.name ?? new URL(brand.storeUrl).hostname}`}
        </h1>
        <Button variant="ghost" size="sm" aria-pressed={open} onClick={() => setPanelOpen(!open)}>
          {open ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />} {open ? "Hide board" : "Show board"}
        </Button>
      </header>
      <div ref={container} className="flex min-h-0 flex-1">
        <div className={`flex min-h-0 min-w-0 flex-1 justify-center ${open ? "" : "px-4"}`}>
          <ChatPanel
            session={session}
            brand={brand}
            campaignId={campaignId}
            initialMessages={initialMessages}
            onCampaignConfirmed={selectCampaign}
            registerAsk={registerAsk}
            className={open ? "w-full" : "w-full max-w-3xl"}
          />
        </div>
        {open ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize board"
              tabIndex={0}
              onPointerDown={startDrag}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") nudge(40);
                if (e.key === "ArrowRight") nudge(-40);
              }}
              className="w-1.5 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
            />
            <div className="flex min-h-0 shrink-0 flex-col" style={{ width: width ?? "55%" }} data-testid="board-panel">
              <Board brandId={brand.id} sessionId={session.id} campaignId={campaignId} onSelectCampaign={selectCampaign} onAsk={(text) => ask.current(text)} />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
