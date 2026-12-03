"use client";

import { useState, useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircleIcon, RotateCwIcon } from "lucide-react";
import { retryVariantsAction } from "@/app/actions";
import { boardCache, type AdView, type VariantView } from "@/lib/ads";
import { useBoard } from "@/hooks/use-board";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Shimmer } from "@/components/ai-elements/shimmer";

// The Ads tab (Product & UX Design, step 5): one 9:16 tile per ad, showing its newest variant.
// Tiles appear as "generating…" and switch to the finished image as data-variant parts arrive.
// Each tile is named by its board position ("Ad 1"), the name the agent will use too (Kai, 12-02);
// the board is sorted by ads.position, so the list order is that position. A finished tile shows
// "Review" on hover or keyboard focus; a failed one has Retry, which runs directly (Kai, 12-02).

export function latestVariant(ad: AdView): VariantView | undefined {
  return ad.variants.at(-1);
}

export function AdsGrid({ brandId, campaignId, onOpen }: { brandId: string; campaignId: string; onOpen?: (adId: string) => void }) {
  const { data: board, isPending } = useBoard(brandId, campaignId);
  const retries = useRetry(brandId, campaignId);
  if (isPending) return <div className="h-80 w-full animate-pulse rounded-xl bg-muted/40" />;
  const ads = board?.ads ?? [];
  if (ads.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
        No ads in this campaign yet. They appear here as they&apos;re generated.
      </div>
    );
  }
  const reviewable = ads.some((ad) => REVIEWABLE.includes(latestVariant(ad)?.status ?? ""));
  const failed = ads.map((ad) => latestVariant(ad)).filter((v): v is VariantView => v?.status === "failed" && !retries.retrying.has(v.id));
  return (
    <div className="@container flex w-full flex-col gap-3">
      {(reviewable && onOpen) || failed.length > 1 ? (
        <div className="flex min-h-8 items-center justify-between gap-2 text-muted-foreground text-xs">
          <span>{reviewable && onOpen ? "Click an ad to review it: approve, reject, or ask for changes." : ""}</span>
          {failed.length > 1 ? (
            <Button type="button" size="sm" variant="outline" onClick={() => retries.retry(failed.map((v) => v.id))}>
              <RotateCwIcon /> Retry failed ({failed.length})
            </Button>
          ) : null}
        </div>
      ) : null}
      {retries.error ? (
        <p role="alert" className="text-destructive text-xs">
          {retries.error}
        </p>
      ) : null}
      {/* Columns follow the panel's width, not the window's: the panel can be dragged narrow. */}
      <ul aria-label="Ads" className="grid w-full grid-cols-2 gap-4 @2xl:grid-cols-4">
        {ads.map((ad, i) => (
          <AdTile key={ad.id} ad={ad} position={i + 1} onOpen={onOpen} retrying={retries.retrying} onRetry={(id) => retries.retry([id])} />
        ))}
      </ul>
    </div>
  );
}

const REVIEWABLE = ["draft", "approved", "rejected"];

/**
 * Retry for failed variants, shared by the grid: one action retries them all in parallel (the
 * browser sends server actions one at a time), and every tile being retried shows as generating.
 */
function useRetry(brandId: string, campaignId: string) {
  const queryClient = useQueryClient();
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const retry = (variantIds: string[]) => {
    const ids = variantIds.filter((id) => !retrying.has(id));
    if (ids.length === 0) return;
    setError(null);
    setRetrying((current) => new Set([...current, ...ids]));
    startTransition(async () => {
      const result = await retryVariantsAction(brandId, ids).catch(() => ({ ok: false as const, message: "Couldn't retry. Check your connection." }));
      if (!result.ok) setError(result.message);
      else if (result.data.errors.length) setError(result.data.errors[0]);
      await queryClient.invalidateQueries({ queryKey: boardCache.key(brandId, campaignId) });
      setRetrying((current) => new Set([...current].filter((id) => !ids.includes(id))));
    });
  };
  return { retry, retrying, error };
}

function AdTile({
  ad,
  position,
  onOpen,
  retrying,
  onRetry,
}: {
  ad: AdView;
  position: number;
  onOpen?: (adId: string) => void;
  retrying: Set<string>;
  onRetry: (variantId: string) => void;
}) {
  const variant = latestVariant(ad);
  // A retry in flight shows as generating. A failed tile can still be opened, for its earlier
  // versions and for feedback.
  const status = variant && retrying.has(variant.id) ? "generating" : (variant?.status ?? "generating");
  const openable = !!onOpen && status !== "generating";
  return (
    <li aria-label={`Ad ${position}: ${variant?.headline ?? ad.headline}`} data-status={status} className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => onOpen?.(ad.id)}
        disabled={!openable}
        aria-label={openable ? `Review ad ${position}` : `Ad ${position}`}
        className="group relative aspect-[9/16] w-full overflow-hidden rounded-xl border bg-muted/40 text-left"
      >
        {openable && REVIEWABLE.includes(status) ? (
          <span className="absolute inset-0 z-10 flex items-center justify-center bg-black/40 font-medium text-sm text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            Review
          </span>
        ) : null}
        {status === "generating" ? (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-sm">
            <Shimmer>Generating…</Shimmer>
            <span className="text-muted-foreground text-xs">about 20–30 s</span>
          </div>
        ) : status === "failed" ? (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-destructive">
            <AlertCircleIcon className="size-5" />
            Didn&apos;t finish
            {variant?.error ? <span className="text-muted-foreground text-xs">{variant.error}</span> : null}
          </div>
        ) : variant?.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- public Storage URL of the rendered ad
          <img src={variant.imageUrl} alt={`Ad: ${variant.headline}`} className="size-full object-cover" />
        ) : null}
      </button>
      {status === "failed" && variant ? (
        <Button type="button" size="sm" variant="outline" onClick={() => onRetry(variant.id)} aria-label={`Retry ad ${position}`}>
          <RotateCwIcon /> Retry
        </Button>
      ) : null}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="line-clamp-1 text-muted-foreground">
          <span className="font-medium text-foreground">Ad {position}</span> · {ad.productTitle}
        </span>
        <Badge variant={status === "approved" ? "default" : "secondary"}>
          {status === "generating" ? "generating" : status}
          {variant && variant.version > 1 ? ` · v${variant.version}` : ""}
        </Badge>
      </div>
    </li>
  );
}
