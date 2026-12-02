"use client";

import { useState, useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";
import { researchAgainAction } from "@/app/actions";
import { brandKitCache } from "@/lib/brand-kit";
import { useBrandKit } from "@/hooks/use-brand-kit";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BrandKit } from "@/lib/brand-kit";

// The board (Product & UX Design, steps 2–6): Ads, Brand kit and Products tabs. PR 5 fills the brand
// kit; products (PR 6) and ads (PR 7) come next.

const STATUS_LABEL: Record<BrandKit["researchStatus"], string> = {
  researching: "researching…",
  needs_confirmation: "brand kit to confirm",
  ready: "brand kit confirmed",
  failed: "research failed",
};

export function Board({ brandId }: { brandId: string }) {
  const { data: kit } = useBrandKit(brandId);
  if (!kit) return <section aria-label="Board" className="animate-pulse bg-muted/20" />;
  const host = new URL(kit.storeUrl).hostname;
  return (
    <section aria-label="Board" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-semibold text-xl">{kit.name ?? host}</h1>
        <p className="text-sm text-muted-foreground">
          {host} · {kit.productCount} products · {STATUS_LABEL[kit.researchStatus]}
        </p>
      </div>
      <Tabs defaultValue="ads" className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="ads">Ads</TabsTrigger>
          <TabsTrigger value="brand-kit">Brand kit</TabsTrigger>
          <TabsTrigger value="products">Products ({kit.productCount})</TabsTrigger>
        </TabsList>
        <TabsContent value="ads" className="flex flex-1">
          <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            Your ads appear here once you confirm a campaign.
          </div>
        </TabsContent>
        <TabsContent value="brand-kit">
          <BrandKitView kit={kit} />
        </TabsContent>
        <TabsContent value="products">
          <p className="p-4 text-sm text-muted-foreground">
            {kit.productCount === 0
              ? "I couldn't find products with photos. Paste 1–3 product page links in the chat."
              : `${kit.productCount} products saved from the store.`}
          </p>
        </TabsContent>
      </Tabs>
    </section>
  );
}

function BrandKitView({ kit }: { kit: BrandKit }) {
  const logo = kit.logos.find((l) => l.id === kit.logoAssetId);
  const rows: Array<[string, React.ReactNode]> = [
    [
      "Logo",
      logo?.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed Storage URL, not a static asset
        <img src={logo.url} alt="Brand logo" className="max-h-12 max-w-40 object-contain" />
      ) : (
        "None yet"
      ),
    ],
    [
      "Colors",
      kit.colors.length ? (
        <div className="flex flex-wrap gap-2">
          {kit.colors.map((c) => (
            <span key={c} className="flex items-center gap-1 font-mono text-xs">
              <span className="size-4 rounded border" style={{ background: c }} />
              {c}
            </span>
          ))}
        </div>
      ) : (
        "None yet"
      ),
    ],
    ["Fonts", [kit.fonts.heading, kit.fonts.body].filter(Boolean).join(" · ") || "None yet"],
    ["Voice", kit.voice ?? "—"],
    ["Value proposition", kit.valueProp ?? "—"],
    ["Audience", kit.audience ?? "—"],
  ];
  return (
    <div className="flex flex-col gap-3 p-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant={kit.researchStatus === "ready" ? "default" : "secondary"}>{STATUS_LABEL[kit.researchStatus]}</Badge>
          <span className="text-muted-foreground text-xs">Shared by all chats for {kit.name ?? new URL(kit.storeUrl).hostname}</span>
        </div>
        <ResearchAgain brandId={kit.id} />
      </div>
      <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-3">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">To change it, ask the agent in the chat.</p>
    </div>
  );
}

/**
 * Research again (Kai, 12-02): refreshes the catalog (products that left the store are archived),
 * the homepage text and the currency; the confirmed brand kit stays as it is.
 */
function ResearchAgain({ brandId }: { brandId: string }) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = () =>
    startTransition(async () => {
      setMessage(null);
      const result = await researchAgainAction(brandId).catch(() => ({ ok: false as const, message: "Couldn't research the store. Try again." }));
      if (!result.ok) return setMessage(result.message);
      setMessage(`Updated: ${result.data.productCount} products${result.data.archived ? `, ${result.data.archived} no longer in the store` : ""}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: brandKitCache.key(brandId) }),
        queryClient.invalidateQueries({ queryKey: ["products", brandId] }),
      ]);
    });
  return (
    <div className="flex items-center gap-2">
      {message ? (
        <span role="status" className="text-muted-foreground text-xs">
          {message}
        </span>
      ) : null}
      <Button type="button" size="sm" variant="outline" onClick={run} disabled={pending}>
        <RefreshCwIcon className={pending ? "animate-spin" : ""} /> {pending ? "Researching…" : "Research again"}
      </Button>
    </div>
  );
}
