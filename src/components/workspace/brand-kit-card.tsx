"use client";

import { useRef, useState, useTransition } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, UploadIcon, XIcon } from "lucide-react";
import { saveBrandKitAction, uploadAssetAction } from "@/app/actions";
import { brandKitCache, UPLOAD_BROWSER_LIMIT, type BrandKit, type UploadKind } from "@/lib/brand-kit";
import { downscaleImage } from "@/lib/downscale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AddColor } from "./color-picker";
import { FontPicker } from "./font-picker";

// Stop card 1, "Is this your brand?" (Product & UX Design, step 3). Rendered from the agent's
// confirmBrandKit tool call. "Looks right" saves the edits with saveBrandKit, then onConfirmed sends
// { confirmed: true } back as the tool's result so the agent continues.

type Draft = {
  name: string;
  logoAssetId: string | null;
  colors: string[];
  heading: string;
  body: string;
  headingAssetId: string | null;
  voice: string;
  valueProp: string;
  audience: string;
};

// Source notes (Kai, 12-03): where each value came from, until the user changes that field.
const FOUND = "Found on your site";
const WRITTEN = "Written by AI from your homepage";

function toDraft(kit: BrandKit): Draft {
  return {
    name: kit.name ?? new URL(kit.storeUrl).hostname,
    logoAssetId: kit.logoAssetId ?? kit.logos[0]?.id ?? null,
    colors: kit.colors,
    heading: kit.fonts.heading ?? "",
    body: kit.fonts.body ?? "",
    headingAssetId: kit.fonts.headingAssetId ?? null,
    voice: kit.voice ?? "",
    valueProp: kit.valueProp ?? "",
    audience: kit.audience ?? "",
  };
}

export function BrandKitCard({
  brandId,
  sessionId,
  toolCallId,
  note,
  onConfirmed,
}: {
  brandId: string;
  sessionId: string;
  toolCallId: string;
  note?: string;
  onConfirmed: () => void;
}) {
  // The card appears mid-stream, right after research saved the brand kit, so the cached copy from
  // page load is stale: refetch, and only fill the form from a read that succeeded after the card
  // appeared (a failed read would fill it with pre-research blanks that "Looks right" then saves).
  const { data: kit, isFetchedAfterMount, isError, isFetching, refetch } = useQuery({ ...brandKitCache.options(brandId), refetchOnMount: "always" });
  if (isError && !isFetching) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border p-4 text-sm">
        <span>Couldn&apos;t load the brand kit.</span>
        <Button type="button" size="sm" variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!isFetchedAfterMount || isFetching || !kit) return <div className="h-64 animate-pulse rounded-xl border bg-muted/40" />;
  return <BrandKitForm kit={kit} sessionId={sessionId} toolCallId={toolCallId} note={note} onConfirmed={onConfirmed} />;
}

function BrandKitForm({
  kit,
  sessionId,
  toolCallId,
  note,
  onConfirmed,
}: {
  kit: BrandKit;
  sessionId: string;
  toolCallId: string;
  note?: string;
  onConfirmed: () => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => toDraft(kit));
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  // Fields the user has changed: their source note goes, even if the old value is typed back.
  const [touched, setTouched] = useState<ReadonlySet<keyof Draft>>(() => new Set());
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setTouched((t) => (t.has(key) ? t : new Set(t).add(key)));
  };
  // Notes show only on the card research just filled; once confirmed, the values are the user's.
  const fromResearch = kit.researchStatus === "needs_confirmation";
  const source = (keys: (keyof Draft)[], text: string) =>
    fromResearch && keys.some((k) => !touched.has(k)) && keys.some((k) => !isEmpty(draft[k])) ? text : null;
  const storeFonts = [kit.fonts.heading, kit.fonts.body].filter((f): f is string => !!f);

  const save = () =>
    startSaving(async () => {
      setError(null);
      // A throw inside a transition would reach the error boundary and replace the workspace.
      const result = await saveBrandKitAction(kit.id, sessionId, toolCallId, {
        name: draft.name,
        logoAssetId: draft.logoAssetId,
        colors: draft.colors,
        fonts: { heading: draft.heading.trim() || null, body: draft.body.trim() || null, headingAssetId: draft.headingAssetId },
        voice: draft.voice,
        valueProp: draft.valueProp,
        audience: draft.audience,
      }).catch(() => ({ ok: false as const, message: "Couldn't save. Check your connection and try again." }));
      if (!result.ok) return setError(result.message);
      queryClient.setQueryData(brandKitCache.key(kit.id), result.data);
      onConfirmed();
    });

  return (
    <section aria-label="Brand kit card" className="flex flex-col gap-4 rounded-xl border bg-card p-4 text-sm shadow-xs">
      <div>
        <h3 className="font-semibold text-base">Is this your brand?</h3>
        <p className="text-muted-foreground">{fromResearch ? "Filled in from your site — change anything that's off" : "Fix anything that's wrong; every ad is built from this."}</p>
        {note ? <p className="text-muted-foreground">{note}</p> : null}
      </div>

      <Field label="Brand name" htmlFor="kit-name">
        <Input id="kit-name" value={draft.name} onChange={(e) => set("name", e.target.value)} maxLength={80} />
      </Field>

      <Field label="Logo" source={source(["logoAssetId"], FOUND)}>
        <div className="flex flex-wrap items-center gap-2">
          {kit.logos.map((logo) => (
            <button
              key={logo.id}
              type="button"
              aria-label={`Use logo ${logo.fileName ?? ""}`}
              aria-pressed={draft.logoAssetId === logo.id}
              onClick={() => set("logoAssetId", logo.id)}
              className={`flex h-14 w-24 items-center justify-center rounded-md border bg-[repeating-conic-gradient(#f4f4f5_0_25%,#fff_0_50%)] bg-[length:12px_12px] p-1 ${draft.logoAssetId === logo.id ? "ring-2 ring-primary" : ""}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- signed Storage URL, not a static asset */}
              {logo.url ? <img src={logo.url} alt="Brand logo" className="max-h-full max-w-full object-contain" /> : "logo"}
            </button>
          ))}
          {kit.logos.length === 0 ? <span className="text-muted-foreground">No logo found. Upload one.</span> : null}
          <UploadButton
            brandId={kit.id}
            kind="logo"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            label="Upload logo"
            onUploaded={(id) => set("logoAssetId", id)}
            onError={setError}
          />
        </div>
      </Field>

      <Field label="Colors" source={source(["colors"], FOUND)}>
        <div className="flex flex-wrap items-center gap-2">
          {draft.colors.map((color, index) => (
            <div key={index} className="flex items-center gap-1 rounded-md border py-0.5 pr-1 pl-0.5">
              <input
                type="color"
                aria-label={`Color ${index + 1}`}
                value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#000000"}
                onChange={(e) => set("colors", draft.colors.map((c, i) => (i === index ? e.target.value.toUpperCase() : c)))}
                className="size-7 cursor-pointer rounded border-0 bg-transparent p-0"
              />
              <span className="font-mono text-xs">{color}</span>
              <button
                type="button"
                aria-label={`Remove ${color}`}
                onClick={() => set("colors", draft.colors.filter((_, i) => i !== index))}
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          ))}
          {draft.colors.length < 8 ? (
            <AddColor brandId={kit.id} logoAssetId={draft.logoAssetId} existing={draft.colors} onAdd={(hex) => set("colors", [...draft.colors, hex])} />
          ) : null}
        </div>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Headings font" htmlFor="kit-heading" source={source(["heading"], FOUND)}>
          <FontPicker id="kit-heading" label="Headings font" value={draft.heading} storeFonts={storeFonts} onChange={(f) => set("heading", f)} />
        </Field>
        <Field label="Text font" htmlFor="kit-body" source={source(["body"], FOUND)}>
          <FontPicker id="kit-body" label="Text font" value={draft.body} storeFonts={storeFonts} onChange={(f) => set("body", f)} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        {draft.headingAssetId ? (
          <span className="flex items-center gap-1">
            <CheckIcon className="size-4 text-emerald-600" />
            Headlines use {kit.fontFiles.find((f) => f.id === draft.headingAssetId)?.fileName ?? "your uploaded font"}
            <button type="button" aria-label="Stop using the uploaded font" onClick={() => set("headingAssetId", null)}>
              <XIcon className="size-3.5" />
            </button>
          </span>
        ) : (
          <span>Have the real font file? Upload it for headlines.</span>
        )}
        <UploadButton
          brandId={kit.id}
          kind="font"
          accept=".woff,.woff2,.ttf,.otf"
          label="Upload font"
          onUploaded={(id) => set("headingAssetId", id)}
          onError={setError}
        />
      </div>

      <Field label="Voice" htmlFor="kit-voice" source={source(["voice"], WRITTEN)}>
        <GrowingText id="kit-voice" value={draft.voice} onChange={(v) => set("voice", v)} maxLength={120} placeholder="e.g. playful, giftable" />
      </Field>
      <Field label="Value proposition" htmlFor="kit-value" source={source(["valueProp"], WRITTEN)}>
        <GrowingText id="kit-value" value={draft.valueProp} onChange={(v) => set("valueProp", v)} maxLength={200} />
      </Field>
      <Field label="Audience" htmlFor="kit-audience" source={source(["audience"], WRITTEN)}>
        <GrowingText id="kit-audience" value={draft.audience} onChange={(v) => set("audience", v)} maxLength={200} />
      </Field>

      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Looks right"}
        </Button>
      </div>
    </section>
  );
}

function isEmpty(value: Draft[keyof Draft]): boolean {
  return value === null || (Array.isArray(value) ? value.length === 0 : String(value).trim() === "");
}

function Field({ label, htmlFor, source, children }: { label: string; htmlFor?: string; source?: string | null; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {source ? <span className="text-muted-foreground text-xs">{source}</span> : null}
    </div>
  );
}

/** Voice, value proposition and audience: grows with its text up to a few lines, then scrolls. */
function GrowingText({ id, value, onChange, maxLength, placeholder }: { id: string; value: string; onChange: (value: string) => void; maxLength: number; placeholder?: string }) {
  return (
    <Textarea
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      maxLength={maxLength}
      placeholder={placeholder}
      rows={1}
      className="field-sizing-content max-h-40 min-h-9 resize-y overflow-y-auto"
    />
  );
}

function UploadButton({
  brandId,
  kind,
  accept,
  label,
  onUploaded,
  onError,
}: {
  brandId: string;
  kind: UploadKind;
  accept: string;
  label: string;
  onUploaded: (assetId: string) => void;
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, startUploading] = useTransition();

  const upload = (picked: File) =>
    startUploading(async () => {
      onError(null);
      let file: File;
      try {
        file = kind === "font" ? picked : await downscaleImage(picked);
      } catch {
        return onError("That image couldn't be read. Use PNG, JPG, WebP or SVG.");
      }
      if (file.size > UPLOAD_BROWSER_LIMIT) return onError("Files can be at most 4 MB");
      const form = new FormData();
      form.set("brandId", brandId);
      form.set("kind", kind);
      form.set("file", file);
      const result = await uploadAssetAction(form).catch(() => ({ ok: false as const, message: "Upload failed. Check your connection and try again." }));
      if (!result.ok) return onError(result.message);
      await queryClient.invalidateQueries({ queryKey: brandKitCache.key(brandId) });
      onUploaded(result.data.id);
    });

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) upload(file);
        }}
      />
      <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
        <UploadIcon /> {uploading ? "Uploading…" : label}
      </Button>
    </>
  );
}
