import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createElement } from "react";
import satori from "satori";

// Fonts for the render step (Technical Design section 5, "Fonts"). Vercel's servers have no system
// fonts, so satori gets font files as buffers. Order: the brand's uploaded font → the Google font
// Firecrawl named (Google's CSS API returns a static file for one weight, checked 12-01) → bundled
// Inter (static Regular and Bold, so headlines can be bold).

export type FontFile = { name: string; data: Buffer; weight: 400 | 700 };

const FONTS_DIR = path.join(process.cwd(), "src/server/render/fonts");
let bundled: Promise<{ regular: Buffer; bold: Buffer }> | undefined;

function bundledInter() {
  bundled ??= Promise.all([readFile(path.join(FONTS_DIR, "Inter-Regular.woff")), readFile(path.join(FONTS_DIR, "Inter-Bold.woff"))]).then(
    ([regular, bold]) => ({ regular, bold }),
  );
  return bundled;
}

/** Firecrawl reports "Exo2"; Google's family is "Exo 2". Try the name as given, then spaced. */
export function googleFamilyCandidates(name: string): string[] {
  const trimmed = name.trim().replace(/["']/g, "");
  const spaced = trimmed
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/[-_]+/g, " ");
  return [...new Set([trimmed, spaced])].filter((n) => /^[A-Za-z0-9 ]{2,60}$/.test(n));
}

const GENERIC = /^(system-ui|sans-serif|serif|monospace|inherit|initial|-apple-system|blinkmacsystemfont|helvetica|arial|times new roman)$/i;
const googleCache = new Map<string, Promise<Buffer | null>>();

async function fetchGoogleFont(family: string, weight: number | null): Promise<Buffer | null> {
  const key = `${family}:${weight ?? "default"}`;
  if (!googleCache.has(key)) {
    googleCache.set(
      key,
      (async () => {
        const query = weight ? `${encodeURIComponent(family)}:wght@${weight}` : encodeURIComponent(family);
        const css = await fetch(`https://fonts.googleapis.com/css2?family=${query}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!css.ok) return null;
        const url = (await css.text()).match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/)?.[1];
        if (!url) return null;
        const file = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!file.ok) return null;
        const data = Buffer.from(await file.arrayBuffer());
        return isVariableFont(data) ? null : data; // satori would draw a variable font at regular weight
      })().catch(() => null),
    );
  }
  const data = await googleCache.get(key)!;
  // Only successes stay cached: one timeout mustn't put a brand on Inter for the process's life.
  if (!data) googleCache.delete(key);
  return data;
}

/** A variable font has an `fvar` table; satori renders it at its default weight only. */
export function isVariableFont(data: Buffer): boolean {
  if (data.length < 12) return false;
  const tag = data.subarray(0, 4).toString("latin1");
  if (tag === "wOFF" || tag === "wOF2") return false; // compressed: can't read tables cheaply; uploads are trusted as given
  const tables = data.readUInt16BE(4);
  for (let i = 0; i < tables && 12 + 16 * i + 4 <= data.length; i++) {
    if (data.subarray(12 + 16 * i, 16 + 16 * i).toString("latin1") === "fvar") return true;
  }
  return false;
}

async function googleFont(name: string | null, weight: 400 | 700): Promise<FontFile | null> {
  if (!name || GENERIC.test(name.trim())) return null;
  for (const family of googleFamilyCandidates(name)) {
    const data = await fetchGoogleFont(family, weight);
    if (data) return { name: family, data, weight };
  }
  // Many display fonts (Lobster, Pacifico, Bebas Neue) ship one weight only, and asking for 700
  // fails; the brand's real font in its only weight beats Inter Bold.
  for (const family of googleFamilyCandidates(name)) {
    const data = await fetchGoogleFont(family, null);
    if (data) return { name: family, data, weight };
  }
  return null;
}

/**
 * satori throws on a file it can't parse, which would fail every render for the brand. A tiny test
 * render finds that once, so a broken upload falls back to the Google font or Inter (review finding F6).
 */
async function canRender(font: FontFile): Promise<boolean> {
  try {
    await satori(
      createElement("div", { style: { display: "flex", fontFamily: font.name } }, "Aa"),
      { width: 40, height: 20, fonts: [{ name: font.name, data: font.data, weight: font.weight, style: "normal" }] },
    );
    return true;
  } catch (error) {
    console.error("[fonts] uploaded font can't be rendered; using the fallback", error);
    return false;
  }
}

/** The headline font and the button/offer font for one brand, both bold where the font has a bold. */
export async function loadBrandFonts(fonts: { heading: string | null; body: string | null }, uploadedHeading: Buffer | null): Promise<{ headline: FontFile; text: FontFile }> {
  const inter = await bundledInter();
  const uploaded: FontFile | null = uploadedHeading ? { name: "BrandHeading", data: uploadedHeading, weight: 700 } : null;
  const headline: FontFile =
    (uploaded && (await canRender(uploaded)) ? uploaded : null) ??
    (await googleFont(fonts.heading, 700)) ??
    { name: "Inter", data: inter.bold, weight: 700 };
  const text: FontFile = (await googleFont(fonts.body ?? fonts.heading, 700)) ?? { name: "Inter", data: inter.bold, weight: 700 };
  return { headline, text };
}
