"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import { displayTitle, sessionsCache } from "@/lib/sessions";
import { useBrandKit } from "@/hooks/use-brand-kit";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ChatPanel } from "./chat-panel";
import { Board } from "./board";

export type WorkspaceBrand = { id: string; storeUrl: string; name: string | null; researchStatus: string; productCount: number };
export type WorkspaceSession = { id: string; title: string | null; brandName: string };
/** Sends a chat message on the board's behalf; says why when it can't (a card waiting, agent busy). */
export type AskFn = (text: string) => { sent: true } | { sent: false; reason: string };

// A session (Kai, 12-02), like Claude's artifacts panel: the chat is centered; the board opens as a
// right-hand panel once there's something to show (the store has products, or research finished).
// The edge between them is a drag handle; the panel's width is remembered in this browser. The
// selected campaign lives in the URL (/sessions/[id]?campaign=<id>), so a reload opens it again.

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

function rememberWidth(value: number) {
  try {
    window.localStorage.setItem(WIDTH_KEY, String(Math.round(value)));
  } catch {
    // storage unavailable: the width just isn't remembered
  }
}

// The remembered width, read without an effect; the server and the first paint use the default.
const noSubscribe = () => () => {};
function useSavedWidth(): number | null {
  return useSyncExternalStore(noSubscribe, savedWidth, () => null);
}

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

  // The title follows the sidebar's list, where the model's title arrives after the first reply.
  const { data: sessions } = useQuery(sessionsCache.options());
  const title = sessions?.find((s) => s.id === session.id)?.title ?? session.title;

  // From the live brand kit (re-read when a reply finishes), so the panel opens once research is done.
  const { data: kit } = useBrandKit(brand.id);
  const hasContent = (kit?.productCount ?? brand.productCount) > 0 || (kit?.researchStatus ?? brand.researchStatus) !== "researching";
  // On a phone the board covers the chat when open, so it opens only when asked.
  const isMobile = useIsMobile();
  const [panelOpen, setPanelOpen] = useState<boolean | null>(null); // null: follow hasContent
  const open = panelOpen ?? (hasContent && !isMobile);

  const container = useRef<HTMLDivElement>(null);
  const saved = useSavedWidth();
  const [dragged, setDragged] = useState<number | null>(null);
  const width = dragged ?? saved;

  const clamp = (value: number) => {
    const box = container.current?.getBoundingClientRect();
    return box ? Math.min(Math.max(value, MIN_PANEL), Math.max(MIN_PANEL, box.width - MIN_CHAT)) : value;
  };

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    let last: number | null = null;
    const move = (e: PointerEvent) => {
      last = clamp(box.right - e.clientX);
      setDragged(last);
    };
    // Losing the capture ends every drag: a release, a cancel (a touch taken for scrolling), or the
    // handle going away mid-drag.
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      if (last) rememberWidth(last);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
  };

  const nudge = (delta: number) => {
    const box = container.current?.getBoundingClientRect();
    const next = clamp((width ?? (box ? box.width * 0.55 : 600)) + delta);
    setDragged(next);
    rememberWidth(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger />
        <h1 className="min-w-0 flex-1 truncate font-medium text-sm">{displayTitle({ title, brandName: session.brandName })}</h1>
        <Button variant="ghost" size="sm" aria-pressed={open} onClick={() => setPanelOpen(!open)}>
          {open ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />} {open ? "Hide board" : "Show board"}
        </Button>
      </header>
      <div ref={container} className="relative flex min-h-0 flex-1">
        <div className={`flex min-h-0 min-w-0 flex-1 justify-center ${open ? "" : "px-4"}`}>
          <ChatPanel
            session={session}
            brand={brand}
            initialMessages={initialMessages}
            campaignId={campaignId}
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
              aria-controls="board-panel"
              aria-valuenow={Math.round(width ?? 0) || undefined}
              aria-valuemin={MIN_PANEL}
              aria-valuetext={width ? `Board ${Math.round(width)} pixels wide` : "Board at its default width"}
              tabIndex={0}
              onPointerDown={startDrag}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") nudge(40);
                if (e.key === "ArrowRight") nudge(-40);
              }}
              className="hidden w-1.5 shrink-0 cursor-col-resize touch-none bg-border transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none md:block"
            />
            {/* On a phone the board covers the chat; from md up it sits beside it at the dragged width,
                capped by the window (on very narrow md layouts the board's own minimum wins). Until
                the user opens it, CSS keeps it off phones, since the phone check runs after hydration. */}
            <div
              id="board-panel"
              className={`absolute inset-0 z-20 flex min-h-0 flex-col bg-background ${panelOpen === null ? "max-md:hidden" : ""} md:static md:w-[var(--board-width)] md:min-w-[var(--board-min)] md:max-w-[var(--board-max)] md:shrink-0`}
              style={
                {
                  "--board-width": typeof width === "number" ? `${width}px` : "55%",
                  "--board-min": `${MIN_PANEL}px`,
                  "--board-max": `calc(100% - ${MIN_CHAT}px)`,
                } as React.CSSProperties
              }
              data-testid="board-panel"
            >
              <Board
                brandId={brand.id}
                sessionId={session.id}
                campaignId={campaignId}
                onSelectCampaign={selectCampaign}
                onAsk={(text) => {
                  const result = ask.current(text);
                  // On a phone the board covers the chat: show the chat, where the reply arrives.
                  if (result.sent && isMobile) setPanelOpen(false);
                  return result;
                }}
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
