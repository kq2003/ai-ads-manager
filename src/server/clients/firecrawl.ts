import "server-only";
import Firecrawl, { type BrandingProfile, type ProductProfile } from "@mendable/firecrawl-js";
import { ExternalServiceError } from "@/lib/errors";
import { isPublicHttpUrl } from "@/lib/url";
import { requireEnv } from "../env";
import type { CatalogProduct } from "./shopify";

// Firecrawl: brand identity + homepage text (`branding` + `markdown` formats, probe T4) and product
// pages (`product` format, probe T5). Firecrawl fetches pages on its own servers; we only check that
// the URLs we hand it are public http(s).

const TIMEOUT_MS = 30_000;

let client: Firecrawl | undefined;
function firecrawl(): Firecrawl {
  client ??= new Firecrawl({ apiKey: requireEnv("FIRECRAWL_API_KEY"), timeoutMs: TIMEOUT_MS, maxRetries: 1 });
  return client;
}

function assertPublic(url: string) {
  if (!isPublicHttpUrl(url)) throw new ExternalServiceError("web", "blocked_address", `Refused to scrape ${url}`);
}

/** How long the one retry waits: a slow page or a rate limit often clears in a few seconds (Q3). */
export const RETRY_WAIT_MS = 3000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withOneRetry<T>(what: string, run: () => Promise<T>, wait: (ms: number) => Promise<unknown> = sleep): Promise<T> {
  try {
    return await run();
  } catch {
    await wait(RETRY_WAIT_MS);
    try {
      return await run();
    } catch (error) {
      throw new ExternalServiceError(
        "firecrawl",
        "scrape_failed",
        `Firecrawl couldn't read ${what}: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    }
  }
}

export type BrandingResult = {
  brandName: string | null;
  logoUrl: string | null;
  colors: { role: string; hex: string }[];
  fonts: string[];
  markdown: string;
  raw: BrandingProfile | null;
};

const HEX = /^#[0-9a-f]{3,8}$/i;
const COLOR_ROLES = ["primary", "secondary", "accent", "background", "textPrimary", "link"] as const;

/** Picks the brand colors we use, de-duplicated, in role order. */
export function brandColors(branding: BrandingProfile | null | undefined): { role: string; hex: string }[] {
  const seen = new Set<string>();
  const colors: { role: string; hex: string }[] = [];
  for (const role of COLOR_ROLES) {
    const hex = branding?.colors?.[role];
    if (!hex || !HEX.test(hex)) continue;
    const key = hex.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    colors.push({ role, hex: key });
  }
  return colors;
}

export function brandFonts(branding: BrandingProfile | null | undefined): string[] {
  return [...new Set((branding?.fonts ?? []).map((f) => f.family).filter(Boolean))];
}

export function toBrandingResult(doc: { branding?: BrandingProfile; markdown?: string }): BrandingResult {
  const branding = doc.branding ?? null;
  return {
    brandName: branding?.brandName ?? null,
    logoUrl: branding?.logo ?? branding?.images?.logo ?? null,
    colors: brandColors(branding),
    fonts: brandFonts(branding),
    markdown: doc.markdown ?? "",
    raw: branding,
  };
}

export async function getBranding(url: string): Promise<BrandingResult> {
  assertPublic(url);
  const doc = await withOneRetry(url, () => firecrawl().scrape(url, { formats: ["branding", "markdown"], timeout: TIMEOUT_MS }));
  return toBrandingResult(doc);
}

/** Maps Firecrawl's product format to a product row; null when it found no product or no photo. */
export function toCatalogProductFromPage(pageUrl: string, product: ProductProfile | null | undefined): CatalogProduct | null {
  if (!product?.title) return null;
  const images = [...new Set(product.variants.flatMap((v) => (v.images ?? []).map((i) => i.url)).filter(Boolean))];
  if (images.length === 0) return null;
  const prices = product.variants.map((v) => v.price?.amount).filter((n): n is number => typeof n === "number");
  const compares = product.variants
    .map((v) => v.sale?.originalPrice?.amount)
    .filter((n): n is number => typeof n === "number");
  const price = prices.length ? Math.min(...prices) : null;
  const compareAt = compares.length ? Math.max(...compares) : null;
  return {
    source: "page",
    external_id: product.url || pageUrl,
    title: product.title.replace(/\s*\|\s*[^|]+$/, "").trim() || product.title,
    description: product.description ?? null,
    url: product.url || pageUrl,
    price,
    compare_at_price: price !== null && compareAt !== null && compareAt > price ? compareAt : null,
    currency: product.variants.find((v) => v.price?.currency)?.price?.currency ?? null,
    available: product.variants.length === 0 || product.variants.some((v) => v.availability?.inStock !== false),
    image_urls: images,
  };
}

export async function readProduct(url: string): Promise<CatalogProduct | null> {
  assertPublic(url);
  const doc = await withOneRetry(url, () => firecrawl().scrape(url, { formats: ["product"], timeout: TIMEOUT_MS }));
  return toCatalogProductFromPage(url, doc.product);
}

/** Product page links found in homepage markdown (Ruggable's homepage had 38, probe T5). */
export function productLinks(markdown: string, storeUrl: string, limit = 10): string[] {
  const host = new URL(storeUrl).hostname.replace(/^www\./, "");
  const found = new Set<string>();
  for (const match of markdown.matchAll(/https?:\/\/[^\s)\]"'<>]+\/products\/[a-z0-9][a-z0-9-]*/gi)) {
    try {
      const url = new URL(match[0]);
      if (url.hostname.replace(/^www\./, "") !== host) continue;
      found.add(`${url.origin}${url.pathname}`);
    } catch {
      // not a URL
    }
    if (found.size >= limit) break;
  }
  return [...found];
}
