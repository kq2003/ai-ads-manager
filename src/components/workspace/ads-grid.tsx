"use client";

import { useState, useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircleIcon, RotateCwIcon } from "lucide-react";
import { retryVariantAction } from "@/app/actions";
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
  const failed = ads.map((ad) => latestVariant(ad)).filter((v): v is VariantView => v?.status === "failed");
  return (
    <div className="@container flex w-full flex-col gap-3">
      {(reviewable && onOpen) || failed.length > 1 ? (
        <div className="flex min-h-8 items-center justify-between gap-2 text-muted-foreground text-xs">
          <span>{reviewable && onOpen ? "Click an ad to review it: approve, reject, or ask for changes." : ""}</span>
          {failed.length > 1 ? <RetryAll brandId={brandId} campaignId={campaignId} variants={failed} /> : null}
        </div>
      ) : null}
      {/* Columns follow the panel's width, not the window's: the panel can be dragged narrow. */}
      <ul aria-label="Ads" className="grid w-full grid-cols-2 gap-4 @2xl:grid-cols-4">
        {ads.map((ad, i) => (
          <AdTile key={ad.id} brandId={brandId} campaignId={campaignId} ad={ad} position={i + 1} onOpen={onOpen} />
        ))}
      </ul>
    </div>
  );
}

const REVIEWABLE = ["draft", "approved", "rejected"];

/** Runs Retry for failed variants and refreshes the board when they're done. */
function useRetry(brandId: string, campaignId: string) {
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const retry = (variantIds: string[]) =>
    startTransition(async () => {
      setError(null);
      const results = await Promise.all(
        variantIds.map((id) => retryVariantAction(brandId, id).catch(() => ({ ok: false as const, message: "Couldn't retry. Check your connection." }))),
      );
      const problem = results.find((r) => !r.ok);
      if (problem && !problem.ok) setError(problem.message);
      await queryClient.invalidateQueries({ queryKey: boardCache.key(brandId, campaignId) });
    });
  return { retry, pending, error };
}

function RetryAll({ brandId, campaignId, variants }: { brandId: string; campaignId: string; variants: VariantView[] }) {
  const { retry, pending, error } = useRetry(brandId, campaignId);
  return (
    <span className="flex items-center gap-2">
      {error ? <span role="alert" className="text-destructive">{error}</span> : null}
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => retry(variants.map((v) => v.id))}>
        <RotateCwIcon className={pending ? "animate-spin" : ""} /> Retry failed ({variants.length})
      </Button>
    </span>
  );
}

function AdTile({ brandId, campaignId, ad, position, onOpen }: { brandId: string; campaignId: string; ad: AdView; position: number; onOpen?: (adId: string) => void }) {
  const variant = latestVariant(ad);
  const { retry, pending, error } = useRetry(brandId, campaignId);
  // A retry in flight shows as generating; a failed tile is retried, not opened.
  const status = pending ? "generating" : (variant?.status ?? "generating");
  const openable = !!onOpen && status !== "generating" && status !== "failed";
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
        <Button type="button" size="sm" variant="outline" onClick={() => retry([variant.id])} aria-label={`Retry ad ${position}`}>
          <RotateCwIcon /> Retry
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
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
