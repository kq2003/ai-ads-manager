"use client";

import { useState, useTransition } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { editVariantTextAction, setVariantStatusAction } from "@/app/actions";
import { boardCache, type AdView, type BoardView, type ReviewStatus, type VariantView } from "@/lib/ads";
import { AD_HEIGHT, AD_WIDTH, SAFE_ZONES } from "@/lib/safe-zones";
import { useBoard } from "@/hooks/use-board";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { AskFn } from "./workspace";
import { GuideUpload } from "./campaign-card";
import { GUIDE_STRENGTHS, type GuideStrength } from "@/lib/campaign";

// The review drawer (Product & UX Design, steps 6–8): one ad up close. Text edits re-render over the
// stored scene (editVariantText); Regenerate sends a chat message so the agent calls
// regenerateVariant and the history stays in the chat; Approve/Reject go through setVariantStatus.

const QUICK_FEEDBACK = ["Bigger product", "Brighter", "Warmer light", "Simpler background"];
const FEEDBACK_MAX = 500;

export function ReviewDrawer({
  brandId,
  campaignId,
  adId,
  onClose,
  onAsk,
}: {
  brandId: string;
  campaignId: string;
  adId: string | null;
  onClose: () => void;
  onAsk: AskFn;
}) {
  const { data: board } = useBoard(brandId, campaignId);
  const ad = board?.ads.find((a) => a.id === adId) ?? null;
  return (
    // Not modal: the chat stays visible and readable while the drawer is open, so the user sees the
    // agent pick up a Regenerate (walkthrough step 6 shows chat, board and drawer side by side).
    <Sheet modal={false} open={!!ad} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-3xl"
        aria-label="Review drawer"
        onInteractOutside={(event) => event.preventDefault()}
      >
        {ad ? <DrawerBody key={ad.id} brandId={brandId} campaignId={campaignId} ad={ad} onAsk={onAsk} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function DrawerBody({ brandId, campaignId, ad, onAsk }: { brandId: string; campaignId: string; ad: AdView; onAsk: AskFn }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const variant = ad.variants.find((v) => v.id === selectedId) ?? ad.variants.at(-1)!;
  const [safeZones, setSafeZones] = useState<"off" | "instagram" | "tiktok">("instagram");

  return (
    <>
      <SheetHeader>
        <SheetTitle>{ad.productTitle}</SheetTitle>
        <SheetDescription>Angle: {ad.angle}</SheetDescription>
      </SheetHeader>
      <div className="grid gap-6 px-4 pb-6 md:grid-cols-[300px_1fr]">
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
          ) : variant.status === "failed" ? (
            <FailedActions variant={variant} onAsk={onAsk} />
          ) : (
            <>
              <TextEditor key={variant.id} brandId={brandId} campaignId={campaignId} variant={variant} />
              <StatusButtons brandId={brandId} campaignId={campaignId} variant={variant} />
            </>
          )}
          <FeedbackBox brandId={brandId} variant={variant} onAsk={onAsk} busy={ad.variants.some((v) => v.status === "generating")} />
        </div>
      </div>
    </>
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

function FailedActions({ variant, onAsk }: { variant: VariantView; onAsk: AskFn }) {
  const [notSent, setNotSent] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-destructive">This version didn&apos;t finish{variant.error ? `: ${variant.error}` : "."}</p>
      <div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            const result = onAsk(`Retry variant ${variant.id}`);
            setNotSent(result.sent ? null : result.reason);
          }}
        >
          Retry
        </Button>
      </div>
      {notSent ? <p role="alert">{notSent}</p> : null}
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
