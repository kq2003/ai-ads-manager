"use client";

import { useState, useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DownloadIcon, PlusIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { researchAgainAction } from "@/app/actions";
import { brandKitCache } from "@/lib/brand-kit";
import { useBrandKit } from "@/hooks/use-brand-kit";
import { useCampaigns } from "@/hooks/use-campaigns";
import { useProducts } from "@/hooks/use-products";
import { useBoard } from "@/hooks/use-board";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BrandKit } from "@/lib/brand-kit";
import type { AskFn } from "./workspace";
import { useDebounced } from "./campaign-card";
import { formatPrice } from "@/lib/campaign";
import { AdsGrid } from "./ads-grid";
import { ReviewDrawer } from "./review-drawer";

// The board (Product & UX Design, steps 2–6): Ads, Brand kit and Products tabs. PR 5 fills the brand
// kit and the campaign switcher with products; ads (PR 7) come next.

const STATUS_LABEL: Record<BrandKit["researchStatus"], string> = {
  researching: "researching…",
  needs_confirmation: "brand kit to confirm",
  ready: "brand kit confirmed",
  failed: "research failed",
};

export function Board({
  brandId,
  sessionId,
  campaignId,
  onSelectCampaign,
  onAsk,
}: {
  brandId: string;
  sessionId: string;
  campaignId: string | null;
  onSelectCampaign: (id: string) => void;
  onAsk: AskFn;
}) {
  const { data: kit } = useBrandKit(brandId);
  // This session's campaigns only (Kai, 12-02); the brand kit and products are the store's.
  const { data: campaigns = [] } = useCampaigns(sessionId);
  const [notSent, setNotSent] = useState<string | null>(null);
  const selected = campaigns.find((c) => c.id === campaignId) ?? campaigns[0] ?? null;
  const [openAdId, setOpenAdId] = useState<string | null>(null);
  const boardCampaignId = campaignId ?? selected?.id ?? null;
  const { data: board } = useBoard(brandId, boardCampaignId);
  const approvedCount = (board?.ads ?? []).filter((a) => a.variants.some((v) => v.status === "approved")).length;
  if (!kit) return <section aria-label="Board" className="animate-pulse bg-muted/20" />;
  const host = new URL(kit.storeUrl).hostname;
  return (
    <section aria-label="Board" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-semibold text-xl">{kit.name ?? host}</h1>
          <p className="text-sm text-muted-foreground">
            {host} · {kit.productCount} products · {STATUS_LABEL[kit.researchStatus]}
          </p>
        </div>
        {kit.researchStatus === "ready" ? (
          <div className="flex items-center gap-2">
            {selected ? (
              <Select value={selected.id} onValueChange={(id) => id && onSelectCampaign(id)}>
                <SelectTrigger aria-label="Campaign" className="w-56">
                  <SelectValue>{selected.name}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {campaigns.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {approvedCount > 0 && boardCampaignId ? (
              <Button asChild size="sm">
                <a href={`/api/brands/${brandId}/export?campaign=${boardCampaignId}`} download>
                  <DownloadIcon /> Download approved ({approvedCount})
                </a>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const result = onAsk("Set up a new campaign");
                setNotSent(result.sent ? null : result.reason);
              }}
            >
              <PlusIcon /> New campaign
            </Button>
            {notSent ? (
              <span role="alert" className="text-destructive text-xs">
                {notSent}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <Tabs defaultValue="ads" className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="ads">Ads</TabsTrigger>
          <TabsTrigger value="brand-kit">Brand kit</TabsTrigger>
          <TabsTrigger value="products">Products ({kit.productCount})</TabsTrigger>
        </TabsList>
        <TabsContent value="ads" className="flex flex-1 items-start">
          {campaignId ?? selected?.id ? (
            <>
              <AdsGrid brandId={brandId} campaignId={(campaignId ?? selected?.id)!} onOpen={setOpenAdId} />
              <ReviewDrawer
                brandId={brandId}
                campaignId={(campaignId ?? selected?.id)!}
                adId={openAdId}
                onClose={() => setOpenAdId(null)}
                onAsk={onAsk}
              />
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
              Your ads appear here once you confirm a campaign.
            </div>
          )}
        </TabsContent>
        <TabsContent value="brand-kit">
          <BrandKitView kit={kit} />
        </TabsContent>
        <TabsContent value="products">
          {kit.productCount === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              {"I couldn't find products with photos. Paste 1–3 product page links in the chat."}
            </p>
          ) : (
            <ProductsTab brandId={brandId} />
          )}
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

function ProductsTab({ brandId }: { brandId: string }) {
  const [q, setQ] = useState("");
  const { data: products = [], isFetching, isError } = useProducts(brandId, { q: useDebounced(q) });
  return (
    <div className="flex flex-col gap-3 p-1">
      <div className="flex max-w-sm items-center gap-2">
        <SearchIcon className="size-4 text-muted-foreground" />
        <Input aria-label="Search products" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" />
      </div>
      <ul aria-label="Products" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {products.map((p) => (
          <li key={p.id} className="flex flex-col gap-1 text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element -- store's own product photo URL */}
            {p.imageUrl ? <img src={p.imageUrl} alt={p.title} className="aspect-square w-full rounded-lg border object-cover" /> : null}
            <span className="line-clamp-2">{p.title}</span>
            <span className="text-muted-foreground">
              {formatPrice(p.price, p.currency)}
              {p.onSale ? " · on sale" : ""}
              {!p.available ? " · sold out" : ""}
            </span>
          </li>
        ))}
      </ul>
      {isError ? <p className="text-sm text-destructive">Couldn&apos;t search the catalog. Try again.</p> : null}
      {!isFetching && !isError && products.length === 0 ? <p className="text-sm text-muted-foreground">No products match.</p> : null}
    </div>
  );
}
