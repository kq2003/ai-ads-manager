"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { editVariantTextAction, retryVariantsAction, setVariantStatusAction } from "@/app/actions";
import { boardCache, type AdView, type BoardView, type ReviewStatus, type VariantView } from "@/lib/ads";
import { AD_HEIGHT, AD_WIDTH, SAFE_ZONES } from "@/lib/safe-zones";
import { useBoard } from "@/hooks/use-board";
import { useIsMobile } from "@/hooks/use-mobile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AskFn } from "./workspace";
import { GuideUpload } from "./campaign-card";
import { GUIDE_STRENGTHS, type GuideStrength } from "@/lib/campaign";

// An ad's detail (Product & UX Design, steps 6–8): one ad up close, in a floating window. Text edits re-render over the
// stored scene (editVariantText); Regenerate sends a chat message so the agent calls
// regenerateVariant and the history stays in the chat; Approve/Reject go through setVariantStatus.

const QUICK_FEEDBACK = ["Bigger product", "Brighter", "Warmer light", "Simpler background"];
const FEEDBACK_MAX = 500;

// The window's place and size, remembered in this browser; the server and first paint use null.
type Frame = { x: number; y: number; w: number; h: number };
const FRAME_KEY = "ad-window-frame";
const MIN_W = 360;
const MIN_H = 320;

let frameCache: { raw: string | null; value: Frame | null } = { raw: null, value: null };
function readFrame(): Frame | null {
  try {
    const raw = window.localStorage.getItem(FRAME_KEY);
    if (raw !== frameCache.raw) {
      const parsed = raw ? (JSON.parse(raw) as Partial<Frame>) : null;
      const valid = parsed && [parsed.x, parsed.y, parsed.w, parsed.h].every((n) => typeof n === "number" && Number.isFinite(n));
      frameCache = { raw, value: valid ? (parsed as Frame) : null };
    }
    return frameCache.value;
  } catch {
    return null;
  }
}
function saveFrame(frame: Frame): boolean {
  try {
    window.localStorage.setItem(FRAME_KEY, JSON.stringify(frame));
    return true;
  } catch {
    return false; // storage unavailable: the window keeps its place until the page reloads
  }
}
// Re-read (and fit again) when the browser window changes size.
function onWindowResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}
let viewportCache = { w: 0, h: 0, key: "" };
function viewport() {
  const key = `${window.innerWidth}x${window.innerHeight}`;
  if (key !== viewportCache.key) viewportCache = { w: window.innerWidth, h: window.innerHeight, key };
  return viewportCache.key;
}

/** Keeps the window on screen: at least its title bar stays reachable. */
function fit(frame: Frame): Frame {
  const w = Math.min(Math.max(frame.w, MIN_W), window.innerWidth);
  const h = Math.min(Math.max(frame.h, MIN_H), window.innerHeight);
  return { w, h, x: Math.min(Math.max(frame.x, 0), window.innerWidth - w), y: Math.min(Math.max(frame.y, 0), window.innerHeight - 48) };
}
function defaultFrame(): Frame {
  const w = Math.min(760, window.innerWidth - 48);
  const h = Math.min(720, window.innerHeight - 96);
  return { w, h, x: window.innerWidth - w - 24, y: 72 };
}

/**
 * An ad's detail (Product & UX Design, step 6; Kai, 12-03): a floating window over the page, moved
 * by its title bar and resized from its corner, remembered in this browser. Not modal: no overlay
 * and no focus trap, so the chat stays usable and shows the agent picking up a Regenerate. On a
 * phone it fills the screen.
 */
export function AdDetailWindow({
  brandId,
  campaignId,
  adId,
  onOpen,
  onClose,
  onAsk,
}: {
  brandId: string;
  campaignId: string;
  adId: string | null;
  onOpen: (adId: string) => void;
  onClose: () => void;
  onAsk: AskFn;
}) {
  const { data: board } = useBoard(brandId, campaignId);
  const ads = board?.ads ?? [];
  const index = ads.findIndex((a) => a.id === adId);
  const ad = index >= 0 ? ads[index] : null;
  const isMobile = useIsMobile();
  const saved = useSyncExternalStore(onWindowResize, readFrame, () => null);
  useSyncExternalStore(onWindowResize, viewport, () => ""); // re-render on window resize, so fit() runs again
  const [moved, setMoved] = useState<Frame | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const frame = moved ?? saved;

  // Focus moves into the window when it opens (or shows another ad), so keyboard users land there;
  // Esc closes it from anywhere on the page, as the old drawer did.
  // onClose is a new function on every board render; read it through a ref so the window only takes
  // focus when it opens or shows another ad, never while the user types in the chat.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  const isOpen = !!ad;
  useEffect(() => {
    if (!isOpen) return;
    // Focus once when the window opens; ‹ › keep focus on their button.
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      // Esc meant for another open menu, list or dialog stays with it.
      const target = e.target instanceof Element ? e.target : null;
      const other = target?.closest('[role="menu"], [role="listbox"], [role="dialog"]');
      if (other && other !== box.current) return;
      close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen]);

  // A corner resize changes the element's size; keep it with the position.
  useEffect(() => {
    const el = box.current;
    if (!el || isMobile || !ad) return;
    const observer = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      const next = { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
      // Only a corner resize is saved: a size forced by a smaller browser window (fit) isn't.
      const expected = fit(readFrame() ?? defaultFrame());
      if (Math.abs(expected.w - next.w) > 1 || Math.abs(expected.h - next.h) > 1) saveFrame(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isMobile, ad]);

  if (!ad) return null;

  const startMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    const el = box.current;
    if (!el) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const rect = el.getBoundingClientRect();
    const dx = event.clientX - rect.left;
    const dy = event.clientY - rect.top;
    let last: Frame | null = null;
    const move = (e: PointerEvent) => {
      last = fit({ x: e.clientX - dx, y: e.clientY - dy, w: rect.width, h: rect.height });
      setMoved(last);
    };
    // Losing the capture ends every drag: a release, a cancel, or the window closing mid-drag.
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      // Once saved, the saved frame is the one source, so a later corner resize isn't undone.
      if (last && saveFrame(last)) setMoved(null);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
  };

  const shown = isMobile ? null : fit(frame ?? defaultFrame());
  const titleId = `ad-window-title-${ad.id}`;
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`fixed z-50 flex flex-col overflow-hidden border bg-background shadow-2xl outline-none ${
        shown ? "resize rounded-xl" : "inset-0"
      }`}
      style={shown ? { left: shown.x, top: shown.y, width: shown.w, height: shown.h, minWidth: MIN_W, minHeight: MIN_H, maxWidth: "100vw", maxHeight: "100dvh" } : undefined}
    >
      <div
        onPointerDown={isMobile ? undefined : startMove}
        className={`flex h-11 shrink-0 items-center gap-2 border-b px-3 ${isMobile ? "" : "cursor-move touch-none select-none"}`}
        data-testid="ad-window-title-bar"
      >
        <h2 id={titleId} className="min-w-0 flex-1 truncate font-medium text-sm">
          Ad {ad.position} of {ads.length} · {ad.productTitle}
        </h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous ad" disabled={index === 0} onClick={() => onOpen(ads[index - 1].id)}>
          <ChevronLeftIcon />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Next ad" disabled={index === ads.length - 1} onClick={() => onOpen(ads[index + 1].id)}>
          <ChevronRightIcon />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {/* Everything in the detail scrolls inside the window, at any size. */}
      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="ad-window-body">
        <DrawerBody key={ad.id} brandId={brandId} campaignId={campaignId} ad={ad} onAsk={onAsk} />
      </div>
    </div>
  );
}

function DrawerBody({ brandId, campaignId, ad, onAsk }: { brandId: string; campaignId: string; ad: AdView; onAsk: AskFn }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const variant = ad.variants.find((v) => v.id === selectedId) ?? ad.variants.at(-1)!;
  const [safeZones, setSafeZones] = useState<"off" | "instagram" | "tiktok">("instagram");
  const [retryError, setRetryError] = useState<string | null>(null);

  return (
    <div className="@container">
      <p className="px-4 pt-3 pb-2 text-muted-foreground text-sm">Angle: {ad.angle}</p>
      {retryError ? (
        <p role="alert" className="px-4 pb-2 text-destructive text-sm">
          {retryError}
        </p>
      ) : null}
      <div className="grid gap-6 px-4 pb-6 @2xl:grid-cols-[300px_1fr]">
        <div className="flex flex-col gap-3">
          <Preview variant={variant} safeZones={safeZones} />
          <div role="radiogroup" aria-label="Safe zones" className="flex items-center gap-3 text-sm">
            <span className="text-muted-foreground">Safe zones:</span>
            {(["off", "instagram", "tiktok"] as const).map((z) => (
              <label key={z} className="flex items-center gap-1 capitalize">
                <input type="radio" name="safe-zones" checked={safeZones === z} onChange={() => setSafeZones(z)} />
                {z === "off" ? "off" : z === "tiktok" ? "TikTok" : "Instagram"}
              </label>
            ))}
          </div>
          <ul aria-label="Variants" className="flex flex-wrap gap-2">
            {ad.variants.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(v.id)}
                  aria-pressed={v.id === variant.id}
                  className={`flex flex-col items-start rounded-md border px-2 py-1 text-left text-xs ${v.id === variant.id ? "ring-2 ring-primary" : ""}`}
                >
                  <span className="font-medium">
                    v{v.version} · {v.status}
                  </span>
                  {v.feedback ? <span className="line-clamp-2 max-w-40 text-muted-foreground">{v.feedback}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-5">
          {variant.status === "generating" ? (
            <p className="text-sm text-muted-foreground">This version is still generating…</p>
          ) : variant.status === "failed" && variant.id === ad.variants.at(-1)?.id ? (
            <FailedActions brandId={brandId} campaignId={campaignId} adId={ad.id} variant={variant} onError={setRetryError} />
          ) : variant.status === "failed" ? (
            <p className="text-sm text-destructive">This version didn&apos;t finish. Ask for changes below to make a new one.</p>
          ) : (
            <>
              <TextEditor key={variant.id} brandId={brandId} campaignId={campaignId} variant={variant} />
              <StatusButtons brandId={brandId} campaignId={campaignId} variant={variant} />
            </>
          )}
          <FeedbackBox brandId={brandId} variant={variant} onAsk={onAsk} busy={ad.variants.some((v) => v.status === "generating")} />
        </div>
      </div>
    </div>
  );
}

function Preview({ variant, safeZones }: { variant: VariantView; safeZones: "off" | "instagram" | "tiktok" }) {
  const zone = safeZones === "off" ? null : SAFE_ZONES[safeZones];
  const pct = (px: number, of: number) => `${(px / of) * 100}%`;
  return (
    <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border bg-muted/40" aria-label="Ad preview">
      {variant.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- public Storage URL of the rendered ad
        <img src={variant.imageUrl} alt={`Ad: ${variant.headline}`} className="size-full object-cover" />
      ) : null}
      {zone ? (
        <>
          <div data-testid="safe-zone-top" className="absolute inset-x-0 top-0 bg-black/45" style={{ height: pct(zone.top, AD_HEIGHT) }} />
          <div data-testid="safe-zone-bottom" className="absolute inset-x-0 bottom-0 bg-black/45" style={{ height: pct(zone.bottom, AD_HEIGHT) }} />
          {zone.right ? (
            <div
              className="absolute right-0 bg-black/30"
              style={{ top: pct(zone.top, AD_HEIGHT), bottom: pct(zone.bottom, AD_HEIGHT), width: pct(zone.right, AD_WIDTH) }}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function TextEditor({ brandId, campaignId, variant }: { brandId: string; campaignId: string; variant: VariantView }) {
  const queryClient = useQueryClient();
  const [headline, setHeadline] = useState(variant.headline);
  const [cta, setCta] = useState(variant.cta);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const changed = headline !== variant.headline || cta !== variant.cta;

  const save = () =>
    startSaving(async () => {
      setError(null);
      const result = await editVariantTextAction(brandId, variant.id, { headline, cta });
      if (!result.ok) return setError(result.message);
      queryClient.setQueryData<BoardView>(boardCache.key(brandId, campaignId), (board) =>
        board ? { ...board, ads: board.ads.map((a) => ({ ...a, variants: a.variants.map((v) => (v.id === result.data.id ? result.data : v)) })) } : board,
      );
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="variant-headline">Headline</Label>
        <Input id="variant-headline" value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={48} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="variant-cta">Button text (CTA)</Label>
        <Input id="variant-cta" value={cta} onChange={(e) => setCta(e.target.value)} maxLength={24} />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="button" variant="outline" size="sm" disabled={!changed || saving} onClick={save}>
          {saving ? "Redrawing…" : "Save text"}
        </Button>
      </div>
    </div>
  );
}

function StatusButtons({ brandId, campaignId, variant }: { brandId: string; campaignId: string; variant: VariantView }) {
  const queryClient = useQueryClient();
  const key = boardCache.key(brandId, campaignId);
  // Approve updates the cache right away and rolls back if the action fails (Technical Design section 6).
  const mutation = useMutation({
    mutationFn: async (status: ReviewStatus) => {
      const result = await setVariantStatusAction(brandId, variant.id, status);
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
    onMutate: async (status) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<BoardView>(key);
      queryClient.setQueryData<BoardView>(key, (board) =>
        board
          ? {
              ...board,
              ads: board.ads.map((a) =>
                a.id !== variant.adId
                  ? a
                  : {
                      ...a,
                      variants: a.variants.map((v) =>
                        v.id === variant.id ? { ...v, status } : status === "approved" && v.status === "approved" ? { ...v, status: "draft" } : v,
                      ),
                    },
              ),
            }
          : board,
      );
      return { previous };
    },
    // Roll back and apply only this ad's statuses: data-variant parts may have updated the board
    // (e.g. v2 generating → draft) while the request was in flight, and those must not be undone.
    onError: (_error, _status, context) => {
      const before = context?.previous?.ads.find((a) => a.id === variant.adId)?.variants ?? [];
      queryClient.setQueryData<BoardView>(key, (board) => mergeStatuses(board, variant.adId, before));
    },
    onSuccess: (variants) => queryClient.setQueryData<BoardView>(key, (board) => mergeStatuses(board, variant.adId, variants)),
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Badge variant={variant.status === "approved" ? "default" : "secondary"}>{variant.status}</Badge>
        <Button type="button" size="sm" disabled={mutation.isPending || variant.status === "approved"} onClick={() => mutation.mutate("approved")}>
          Approve
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={mutation.isPending || variant.status === "rejected"} onClick={() => mutation.mutate("rejected")}>
          Reject
        </Button>
      </div>
      {mutation.error ? (
        <p role="alert" className="text-sm text-destructive">
          {mutation.error.message}
        </p>
      ) : null}
    </div>
  );
}

/** Takes the review statuses (draft/approved/rejected) from `from`; leaves generating/failed rows and anything newer alone. */
function mergeStatuses(board: BoardView | undefined, adId: string, from: VariantView[]): BoardView | undefined {
  if (!board) return board;
  const review = new Set(["draft", "approved", "rejected"]);
  const statuses = new Map(from.filter((v) => review.has(v.status)).map((v) => [v.id, v.status]));
  return {
    ...board,
    ads: board.ads.map((a) =>
      a.id !== adId ? a : { ...a, variants: a.variants.map((v) => (review.has(v.status) && statuses.has(v.id) ? { ...v, status: statuses.get(v.id)! } : v)) },
    ),
  };
}

function FailedActions({
  brandId,
  campaignId,
  adId,
  variant,
  onError,
}: {
  brandId: string;
  campaignId: string;
  adId: string;
  variant: VariantView;
  /** Held by the window: this block unmounts while the version shows as generating. */
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const setStatus = (status: VariantView["status"], error: string | null) =>
    queryClient.setQueryData<BoardView>(boardCache.key(brandId, campaignId), (board) =>
      board
        ? { ...board, ads: board.ads.map((a) => (a.id !== adId ? a : { ...a, variants: a.variants.map((v) => (v.id === variant.id ? { ...v, status, error } : v)) })) }
        : board,
    );
  // Retry runs the version again right away, without the agent (gap PR F), like the tile's Retry.
  // It shows as generating everywhere at once (the tile, Retry failed, Regenerate), so nothing else
  // starts a second run while this one waits; a refused retry puts it back to failed.
  const retry = () =>
    startTransition(async () => {
      onError(null);
      setStatus("generating", null);
      const result = await retryVariantsAction(brandId, [variant.id]).catch(() => ({ ok: false as const, message: "Couldn't retry. Check your connection." }));
      const message = !result.ok ? result.message : (result.data.errors[0] ?? null);
      if (message) {
        setStatus("failed", variant.error);
        onError(message);
      }
      await queryClient.invalidateQueries({ queryKey: boardCache.key(brandId, campaignId) });
    });
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-destructive">This version didn&apos;t finish{variant.error ? `: ${variant.error}` : "."}</p>
      <div>
        <Button type="button" size="sm" disabled={pending} onClick={retry}>
          {pending ? "Retrying…" : "Retry"}
        </Button>
      </div>
    </div>
  );
}

function FeedbackBox({ brandId, variant, onAsk, busy }: { brandId: string; variant: VariantView; onAsk: AskFn; busy: boolean }) {
  const [feedback, setFeedback] = useState("");
  const [notSent, setNotSent] = useState<string | null>(null);
  const [guide, setGuide] = useState<{ id: string; url: string | null } | null>(null);
  const [strength, setStrength] = useState<GuideStrength>("balanced");
  const add = (chip: string) => setFeedback((f) => (f.trim() ? `${f.trim().replace(/[.,]$/, "")}, ${chip.toLowerCase()}` : chip));
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <Label htmlFor="variant-feedback">Feedback for a new version</Label>
      <Textarea
        id="variant-feedback"
        value={feedback}
        onChange={(e) => setFeedback(e.target.value.slice(0, FEEDBACK_MAX))}
        rows={3}
        placeholder={variant.version === 1 ? "Tell me what to change" : "What should change in the next version?"}
      />
      <div className="flex flex-wrap gap-1.5">
        {QUICK_FEEDBACK.map((chip) => (
          <Button key={chip} type="button" variant="outline" size="xs" onClick={() => add(chip)}>
            {chip}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Guide image (optional):</span>
        {guide?.url ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed Storage URL
          <img src={guide.url} alt="Guide image" className="h-10 rounded border object-cover" />
        ) : null}
        <GuideUpload brandId={brandId} onUploaded={setGuide} onError={setNotSent} />
        {guide ? (
          <div role="radiogroup" aria-label="Guide image influence" className="flex gap-2">
            {GUIDE_STRENGTHS.map((s) => (
              <label key={s} className="flex items-center gap-1 capitalize">
                <input type="radio" name="regen-strength" checked={strength === s} onChange={() => setStrength(s)} />
                {s}
              </label>
            ))}
          </div>
        ) : null}
      </div>
      <div>
        <Button
          type="button"
          disabled={!feedback.trim() || busy}
          onClick={() => {
            const guideNote = guide ? ` Use guide image ${guide.id} (${strength}).` : "";
            const result = onAsk(`Regenerate variant ${variant.id} (v${variant.version}, "${variant.headline}") with this feedback: ${feedback.trim()}${guideNote}`);
            if (result.sent) {
              setFeedback("");
              setGuide(null);
            }
            setNotSent(result.sent ? null : result.reason);
          }}
        >
          {busy ? "Generating…" : "Regenerate"}
        </Button>
      </div>
      {notSent ? (
        <p role="alert" className="text-sm text-destructive">
          {notSent}
        </p>
      ) : null}
    </div>
  );
}
