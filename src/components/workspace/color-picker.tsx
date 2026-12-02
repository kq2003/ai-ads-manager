"use client";

import { useEffect, useState } from "react";
import { PlusIcon } from "lucide-react";
import { logoColorsAction } from "@/app/actions";
import { toSixDigitHex } from "@/lib/brand-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// "Add color" (Kai, 12-02): instead of adding black, a menu of the logo's most common colors and a
// few neutrals, then a custom picker with a hex field.

const NEUTRALS = ["#FFFFFF", "#F5F1EA", "#333333", "#000000"];

export function AddColor({ brandId, logoAssetId, existing, onAdd }: { brandId: string; logoAssetId: string | null; existing: string[]; onAdd: (hex: string) => void }) {
  const [open, setOpen] = useState(false);
  const [fromLogo, setFromLogo] = useState<string[] | null>(null);
  const [custom, setCustom] = useState("#8FE8B3");
  const [error, setError] = useState<string | null>(null);

  // The logo's colors are read on the server the first time the menu opens for this logo.
  useEffect(() => {
    if (!open || fromLogo !== null) return;
    let cancelled = false;
    logoColorsAction(brandId, logoAssetId)
      .then((result) => !cancelled && setFromLogo(result.ok ? result.data : []))
      .catch(() => !cancelled && setFromLogo([]));
    return () => {
      cancelled = true;
    };
  }, [open, fromLogo, brandId, logoAssetId]);

  const add = (hex: string) => {
    const clean = toSixDigitHex(hex);
    if (!clean) return setError("Use a hex color like #8FE8B3");
    setError(null);
    onAdd(clean);
    setOpen(false);
  };
  const isNew = (hex: string) => !existing.includes(hex.toUpperCase());

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <PlusIcon /> Add color
        </Button>
      </PopoverTrigger>
      <PopoverContent className="flex w-64 flex-col gap-3" align="start" aria-label="Add a color">
        <Swatches title="From your logo" colors={fromLogo === null ? null : fromLogo.filter(isNew)} onPick={add} empty={logoAssetId ? "No other colors in the logo." : "No logo yet."} />
        <Swatches title="Neutrals" colors={NEUTRALS.filter(isNew)} onPick={add} empty="All added." />
        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-xs">Custom</span>
          <div className="flex items-center gap-2">
            <input type="color" aria-label="Pick a custom color" value={toSixDigitHex(custom) ?? "#000000"} onChange={(e) => setCustom(e.target.value.toUpperCase())} className="size-8 cursor-pointer rounded border-0 bg-transparent p-0" />
            <Input aria-label="Hex value" value={custom} onChange={(e) => setCustom(e.target.value)} className="h-8 font-mono" maxLength={9} />
            <Button type="button" size="sm" onClick={() => add(custom)}>
              Add
            </Button>
          </div>
          {error ? (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Swatches({ title, colors, onPick, empty }: { title: string; colors: string[] | null; onPick: (hex: string) => void; empty: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-xs">{title}</span>
      {colors === null ? (
        <span className="text-muted-foreground text-xs">Reading…</span>
      ) : colors.length === 0 ? (
        <span className="text-muted-foreground text-xs">{empty}</span>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {colors.map((hex) => (
            <button key={hex} type="button" aria-label={`Add ${hex}`} title={hex} onClick={() => onPick(hex)} className="size-7 rounded border shadow-xs" style={{ background: hex }} />
          ))}
        </div>
      )}
    </div>
  );
}
