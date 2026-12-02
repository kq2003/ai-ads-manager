"use client";

import { AlertCircleIcon } from "lucide-react";
import type { AdView, VariantView } from "@/lib/ads";
import { useBoard } from "@/hooks/use-board";
import { Badge } from "@/components/ui/badge";
import { Shimmer } from "@/components/ai-elements/shimmer";

// The Ads tab (Product & UX Design, step 5): one 9:16 tile per ad, showing its newest variant.
// Tiles appear as "generating…" and switch to the finished image as data-variant parts arrive.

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
  return (
    <ul aria-label="Ads" className="grid w-full grid-cols-2 gap-4 lg:grid-cols-4">
      {ads.map((ad) => (
        <AdTile key={ad.id} ad={ad} onOpen={onOpen} />
      ))}
    </ul>
  );
}

function AdTile({ ad, onOpen }: { ad: AdView; onOpen?: (adId: string) => void }) {
  const variant = latestVariant(ad);
  const status = variant?.status ?? "generating";
  return (
    <li aria-label={`Ad: ${variant?.headline ?? ad.headline}`} data-status={status} className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => onOpen?.(ad.id)}
        disabled={!onOpen || status === "generating"}
        className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border bg-muted/40 text-left"
      >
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
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="line-clamp-1 text-muted-foreground">{ad.productTitle}</span>
        <Badge variant={status === "approved" ? "default" : "secondary"}>
          {status === "generating" ? "generating" : status}
          {variant && variant.version > 1 ? ` · v${variant.version}` : ""}
        </Badge>
      </div>
    </li>
  );
}
