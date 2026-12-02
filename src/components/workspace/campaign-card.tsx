"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PlusIcon, SearchIcon, UploadIcon, XIcon } from "lucide-react";
import { saveCampaignAction, uploadAssetAction } from "@/app/actions";
import { campaignsCache, GUIDE_STRENGTHS, STYLE_TEMPLATES, type GuideStrength, type ProductView, type StyleTemplateId } from "@/lib/campaign";
import { UPLOAD_BROWSER_LIMIT } from "@/lib/brand-kit";
import { downscaleImage } from "@/lib/downscale";
import { useProducts } from "@/hooks/use-products";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Stop card 2, "New campaign" (Product & UX Design, step 4). Rendered from the agent's
// confirmCampaign tool call, prefilled with its suggestions. "Generate 4 ads" saves it with
// saveCampaign, then onConfirmed sends { confirmed: true, campaignId } back to the agent.

export type CampaignSuggestion = { name?: string; goal?: string; productIds?: string[]; cta?: string };

const MAX_PRODUCTS = 6;

export function CampaignCard({
  brandId,
  sessionId,
  toolCallId,
  suggestion,
  onConfirmed,
}: {
  brandId: string;
  sessionId: string;
  toolCallId: string;
  suggestion: CampaignSuggestion;
  onConfirmed: (campaignId: string, productTitles: string[]) => void;
}) {
  const suggestedIds = (suggestion.productIds ?? []).slice(0, MAX_PRODUCTS);
  const { data: suggested, isPending, isError } = useProducts(brandId, { ids: suggestedIds });
  // If the suggested products can't be loaded, open the card empty rather than spin forever: the
  // chat stays locked while a card waits, so the user must always get a way forward.
  if (suggestedIds.length > 0 && isPending && !isError) return <div className="h-64 animate-pulse rounded-xl border bg-muted/40" />;
  return <CampaignForm brandId={brandId} sessionId={sessionId} toolCallId={toolCallId} suggestion={suggestion} initialProducts={suggested ?? []} onConfirmed={onConfirmed} />;
}

/** Waits until typing pauses before searching (one request, not one per keystroke). */
export function useDebounced<T>(value: T, ms = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function CampaignForm({
  brandId,
  sessionId,
  toolCallId,
  suggestion,
  initialProducts,
  onConfirmed,
}: {
  brandId: string;
  sessionId: string;
  toolCallId: string;
  suggestion: CampaignSuggestion;
  initialProducts: ProductView[];
  onConfirmed: (campaignId: string, productTitles: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const [products, setProducts] = useState<ProductView[]>(initialProducts);
  const [name, setName] = useState(suggestion.name ?? "");
  const [goal, setGoal] = useState(suggestion.goal ?? "");
  const [offer, setOffer] = useState("");
  const [cta, setCta] = useState(suggestion.cta ?? "Shop now");
  const [style, setStyle] = useState<StyleTemplateId>("lifestyle");
  const [guide, setGuide] = useState<{ id: string; url: string | null } | null>(null);
  const [strength, setStrength] = useState<GuideStrength>("balanced");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const save = () =>
    startSaving(async () => {
      setError(null);
      const result = await saveCampaignAction(brandId, sessionId, toolCallId, {
        name,
        goal,
        offer,
        cta,
        productIds: products.map((p) => p.id),
        styleTemplate: style,
        guideAssetId: guide?.id ?? null,
        guideStrength: guide ? strength : null,
      }).catch(() => ({ ok: false as const, message: "Couldn't save. Check your connection and try again." }));
      if (!result.ok) return setError(result.message);
      await queryClient.invalidateQueries({ queryKey: campaignsCache.key(sessionId) });
      onConfirmed(result.data.id, products.map((p) => p.title));
    });

  return (
    <section aria-label="Campaign card" className="flex flex-col gap-4 rounded-xl border bg-card p-4 text-sm shadow-xs">
      <div>
        <h3 className="font-semibold text-base">New campaign</h3>
        <p className="text-muted-foreground">I picked these to start; change anything.</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>Products</Label>
        <ul className="flex flex-wrap gap-2" aria-label="Campaign products">
          {products.map((p) => (
            <li key={p.id} className="flex items-center gap-1.5 rounded-full border py-0.5 pr-1.5 pl-0.5">
              {/* eslint-disable-next-line @next/next/no-img-element -- store's own product photo URL */}
              {p.imageUrl ? <img src={p.imageUrl} alt="" className="size-6 rounded-full object-cover" /> : null}
              <span>{p.title}</span>
              <button type="button" aria-label={`Remove ${p.title}`} onClick={() => setProducts(products.filter((x) => x.id !== p.id))}>
                <XIcon className="size-3.5 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
        {products.length < MAX_PRODUCTS ? (
          picking ? (
            <ProductPicker
              brandId={brandId}
              exclude={products.map((p) => p.id)}
              onPick={(p) => {
                setProducts([...products, p]);
                setPicking(false);
              }}
              onClose={() => setPicking(false)}
            />
          ) : (
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
                <PlusIcon /> Add from catalog
              </Button>
            </div>
          )
        ) : (
          <p className="text-muted-foreground">6 products is the most per campaign.</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="campaign-name">Name</Label>
        <Input id="campaign-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Holiday gifting" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="campaign-goal">Goal</Label>
        <Input id="campaign-goal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={160} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="campaign-offer">Offer (optional)</Label>
        <Input id="campaign-offer" value={offer} onChange={(e) => setOffer(e.target.value)} maxLength={120} placeholder="Only a real one, e.g. 20% off with code GIFT20" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="campaign-cta">Button text (CTA)</Label>
        <Input id="campaign-cta" value={cta} onChange={(e) => setCta(e.target.value)} maxLength={24} />
      </div>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 font-medium text-sm">Style</legend>
        {STYLE_TEMPLATES.map((t) => (
          <label key={t.id} className="flex items-center gap-2">
            <input type="radio" name="style" checked={style === t.id} onChange={() => setStyle(t.id)} />
            {t.label} <span className="text-muted-foreground">· {t.hint}</span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label>Guide image (optional)</Label>
        <div className="flex flex-wrap items-center gap-2">
          {guide?.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed Storage URL
            <img src={guide.url} alt="Guide image" className="h-14 rounded border object-cover" />
          ) : null}
          <GuideUpload brandId={brandId} onUploaded={setGuide} onError={setError} />
          {guide ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setGuide(null)}>
              Remove
            </Button>
          ) : null}
        </div>
        {guide ? (
          <div role="radiogroup" aria-label="Guide image influence" className="flex gap-3">
            {GUIDE_STRENGTHS.map((s) => (
              <label key={s} className="flex items-center gap-1.5 capitalize">
                <input type="radio" name="strength" checked={strength === s} onChange={() => setStrength(s)} />
                {s}
              </label>
            ))}
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" onClick={save} disabled={saving || products.length === 0}>
          {saving ? "Saving…" : "Generate 4 ads"}
        </Button>
      </div>
    </section>
  );
}

function ProductPicker({
  brandId,
  exclude,
  onPick,
  onClose,
}: {
  brandId: string;
  exclude: string[];
  onPick: (product: ProductView) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const { data, isFetching, isError } = useProducts(brandId, { q: useDebounced(q) });
  const results = (data ?? []).filter((p) => !exclude.includes(p.id));
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-2">
      <div className="flex items-center gap-2">
        <SearchIcon className="size-4 text-muted-foreground" />
        <Input autoFocus maxLength={80} aria-label="Search the catalog" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the catalog" />
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <ul className="max-h-56 overflow-y-auto" aria-label="Catalog results">
        {results.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onPick(p)} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- store's own product photo URL */}
              {p.imageUrl ? <img src={p.imageUrl} alt="" className="size-8 rounded object-cover" /> : <span className="size-8 rounded bg-muted" />}
              <span className="flex-1">{p.title}</span>
              {p.price !== null ? <span className="text-muted-foreground">${p.price.toFixed(2)}</span> : null}
            </button>
          </li>
        ))}
        {isError ? <li className="px-2 py-1 text-destructive">Couldn&apos;t search the catalog. Try again.</li> : null}
        {!isFetching && !isError && results.length === 0 ? <li className="px-2 py-1 text-muted-foreground">No products match.</li> : null}
      </ul>
    </div>
  );
}

export function GuideUpload({
  brandId,
  onUploaded,
  onError,
}: {
  brandId: string;
  onUploaded: (guide: { id: string; url: string | null }) => void;
  onError: (message: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, startUploading] = useTransition();
  const upload = (picked: File) =>
    startUploading(async () => {
      onError(null);
      let file: File;
      try {
        file = await downscaleImage(picked);
      } catch {
        return onError("That image couldn't be read. Use PNG, JPG or WebP.");
      }
      if (file.size > UPLOAD_BROWSER_LIMIT) return onError("Files can be at most 4 MB");
      const form = new FormData();
      form.set("brandId", brandId);
      form.set("kind", "guide_image");
      form.set("file", file);
      const result = await uploadAssetAction(form).catch(() => ({ ok: false as const, message: "Upload failed. Check your connection and try again." }));
      if (!result.ok) return onError(result.message);
      onUploaded({ id: result.data.id, url: result.data.url });
    });
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        aria-label="Upload guide image"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) upload(file);
        }}
      />
      <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
        <UploadIcon /> {uploading ? "Uploading…" : "Upload"}
      </Button>
    </>
  );
}
