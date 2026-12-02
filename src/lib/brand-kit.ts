import { z } from "zod";

// The brand kit (Product & UX Design glossary): logo, colors, fonts, voice, value proposition,
// audience. Shared by the server (zod at the API layer) and the browser (useBrandKit), so it has
// no server-only imports.

const Hex = z
  .string()
  .trim()
  .regex(/^#?[0-9a-fA-F]{6}$/, "Colors are 6-digit hex values like #8FE8B3")
  .transform((value) => `#${value.replace(/^#/, "").toUpperCase()}`);

const FontName = z.string().trim().max(60);

export const BrandFonts = z.object({
  heading: FontName.nullable(),
  body: FontName.nullable(),
  /** An uploaded font file (assets row, kind font); used for headlines instead of the font name. */
  headingAssetId: z.string().uuid().nullable().optional(),
});
export type BrandFonts = z.infer<typeof BrandFonts>;

/** What "Looks right" saves (saveBrandKit). Empty text fields are stored as null. */
export const BrandKitInput = z.object({
  name: z.string().trim().min(1, "Add the brand name").max(80),
  logoAssetId: z.string().uuid().nullable(),
  colors: z.array(Hex).max(8, "At most 8 colors"),
  fonts: BrandFonts,
  voice: z.string().trim().max(120).transform(emptyToNull),
  valueProp: z.string().trim().max(200).transform(emptyToNull),
  audience: z.string().trim().max(200).transform(emptyToNull),
});
export type BrandKitInput = z.input<typeof BrandKitInput>;
export type BrandKitValues = z.output<typeof BrandKitInput>;

/** What the agent can change from chat (updateBrandKit): any subset of the fields, fonts included. */
export const BrandKitPatch = BrandKitInput.extend({ fonts: BrandFonts.partial() }).partial();
export type BrandKitPatch = z.output<typeof BrandKitPatch>;

/** Research saves Firecrawl's colors ({ hex, role }); saveBrandKit saves plain hex strings. Read both. */
export function readColors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const hexes = value.map((c) => (typeof c === "string" ? c : c && typeof c === "object" && "hex" in c ? String(c.hex) : null));
  return [...new Set(hexes.map((h) => (h ? toSixDigitHex(h) : null)).filter((h): h is string => h !== null))];
}

/** Firecrawl also reports #RGB and #RRGGBBAA; keep them as #RRGGBB instead of dropping them. */
export function toSixDigitHex(value: string): string | null {
  const hex = value.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join("")}`.toUpperCase();
  if (/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(hex)) return `#${hex.slice(0, 6)}`.toUpperCase();
  return null;
}

/** One font name from what research stored: the first family of a CSS stack, at most 60 characters. */
export function readFontName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const first = value.split(",")[0].trim().replace(/^["']|["']$/g, "").trim();
  return first ? first.slice(0, 60) : null;
}

/** Each field on its own, so one long or odd value doesn't blank both fonts. */
export function readFonts(value: unknown): BrandFonts {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const assetId = typeof raw.headingAssetId === "string" && /^[0-9a-f-]{36}$/i.test(raw.headingAssetId) ? raw.headingAssetId : null;
  return { heading: readFontName(raw.heading), body: readFontName(raw.body), headingAssetId: assetId };
}

function emptyToNull(value: string): string | null {
  return value === "" ? null : value;
}

export type AssetView = { id: string; kind: "logo" | "font" | "product_photo" | "guide_image"; url: string | null; fileName: string | null };

/** GET /api/brands/[id] — the brand and its brand kit. */
export type BrandKit = {
  id: string;
  storeUrl: string;
  name: string | null;
  researchStatus: "researching" | "needs_confirmation" | "ready" | "failed";
  logoAssetId: string | null;
  colors: string[];
  fonts: BrandFonts;
  voice: string | null;
  valueProp: string | null;
  audience: string | null;
  productCount: number;
  /** Logos and fonts the user can pick from on the card; logo URLs are short-lived signed URLs. */
  logos: AssetView[];
  fontFiles: AssetView[];
};

export const brandKitCache = {
  key: (brandId: string) => ["brand", brandId] as const,
  options: (brandId: string) =>
    ({
      queryKey: brandKitCache.key(brandId),
      queryFn: async (): Promise<BrandKit> => {
        const res = await fetch(`/api/brands/${brandId}`);
        if (!res.ok) throw new Error("Couldn't load the brand kit");
        return res.json();
      },
      staleTime: 30_000,
    }) as const,
};

export const UPLOAD_KINDS = ["logo", "font", "guide_image"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

/** Accepted upload types (Technical Design section 7, Limits). */
export const UPLOAD_TYPES: Record<UploadKind, string[]> = {
  logo: ["image/png", "image/jpeg", "image/svg+xml", "image/webp"],
  guide_image: ["image/png", "image/jpeg", "image/webp"],
  font: ["font/woff", "font/woff2", "font/ttf", "font/otf", "application/font-woff", "application/x-font-ttf", "application/x-font-otf", "application/octet-stream"],
};
export const FONT_EXTENSIONS = [".woff", ".woff2", ".ttf", ".otf"];
/** TrueType, OpenType, WOFF and WOFF2 files start with one of these 4-byte tags. */
const FONT_SIGNATURES = ["\x00\x01\x00\x00", "true", "OTTO", "wOFF", "wOF2"];

/** True when the bytes start like a font file; an HTML error page saved as .ttf doesn't (review finding F6). */
export function hasFontSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return FONT_SIGNATURES.includes(String.fromCharCode(...bytes.subarray(0, 4)));
}
/** The browser checks against 3.9 MB because multipart adds 10–20 KB to the 4 MB limit (R5 #3). */
export const UPLOAD_BROWSER_LIMIT = 3.9 * 1024 * 1024;
