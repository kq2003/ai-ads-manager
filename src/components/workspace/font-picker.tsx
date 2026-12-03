"use client";

import { useEffect, useState } from "react";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { FONT_LIST, previewStylesheets, sameFont } from "@/lib/fonts";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// The font dropdown (Kai, 12-02): searchable, and every name is drawn in its own font, so the user
// sees what each one looks like. The store's researched fonts come first. The previews load from
// Google Fonts once, when the dropdown first opens.

const loaded = new Set<string>();

function loadPreviews(storeFonts: string[]) {
  if (typeof document === "undefined") return;
  for (const href of previewStylesheets(storeFonts)) {
    if (loaded.has(href)) continue;
    loaded.add(href);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }
}

export function FontPicker({
  id,
  label,
  value,
  storeFonts,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  /** The fonts research found on the store, listed first. */
  storeFonts: string[];
  onChange: (font: string) => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) loadPreviews(storeFonts);
  }, [open, storeFonts]);

  const fromStore = [...new Set(storeFonts.filter(Boolean))];
  const others = FONT_LIST.filter((f) => !fromStore.some((s) => sameFont(s, f)));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={label} className="w-full justify-between font-normal">
          <span className="truncate" style={value ? { fontFamily: `"${value}", sans-serif` } : undefined}>
            {value || "Pick a font"}
          </span>
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search fonts…" aria-label={`Search ${label.toLowerCase()}`} />
          <CommandList>
            <CommandEmpty>No font matches.</CommandEmpty>
            {fromStore.length ? (
              <CommandGroup heading="From your store">
                {fromStore.map((font) => (
                  <FontOption key={font} font={font} selected={sameFont(font, value)} onSelect={() => (onChange(font), setOpen(false))} />
                ))}
              </CommandGroup>
            ) : null}
            <CommandGroup heading="Google Fonts">
              {others.map((font) => (
                <FontOption key={font} font={font} selected={sameFont(font, value)} onSelect={() => (onChange(font), setOpen(false))} />
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function FontOption({ font, selected, onSelect }: { font: string; selected: boolean; onSelect: () => void }) {
  const display = FONT_LIST.find((f) => sameFont(f, font)) ?? font;
  return (
    <CommandItem value={font} onSelect={onSelect}>
      <span className="flex-1 text-base" style={{ fontFamily: `"${display}", sans-serif` }}>
        {font}
      </span>
      {selected ? <CheckIcon /> : null}
    </CommandItem>
  );
}
