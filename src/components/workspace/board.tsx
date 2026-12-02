"use client";

import type { WorkspaceBrand } from "./workspace";

// The board (Product & UX Design, steps 2–6). PR 4 shows the brand and the empty Ads state; the
// brand kit (PR 5), products (PR 6) and ads (PR 7) fill it in.

export function Board({ brand, productCount }: { brand: WorkspaceBrand; productCount: number }) {
  const host = new URL(brand.storeUrl).hostname;
  return (
    <section aria-label="Board" className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-semibold text-xl">{brand.name ?? host}</h1>
        <p className="text-sm text-muted-foreground">
          {host} · {productCount} products
          {brand.researchStatus === "researching" ? " · researching…" : ""}
        </p>
      </div>
      <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
        Your ads appear here once you confirm a campaign.
      </div>
    </section>
  );
}
