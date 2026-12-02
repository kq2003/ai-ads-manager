import "server-only";
import { z } from "zod";
import { ExternalServiceError } from "@/lib/errors";
import { fetchUntrusted, readJson } from "./http";

// Shopify's public catalog feed: GET {store}/products.json?limit=250&page=N (probe T3).

export const PAGE_SIZE = 250;
export const MAX_PAGES = 10;
const MAX_PAGE_BYTES = 20 * 1024 * 1024;
const BACKOFF_MS = [1000, 2000, 4000];

const ShopifyImage = z.object({
  src: z.string(),
  position: z.number().optional(),
  width: z.number().nullish(),
  height: z.number().nullish(),
});

const ShopifyVariant = z.object({
  price: z.union([z.string(), z.number()]).nullish(),
  compare_at_price: z.union([z.string(), z.number()]).nullish(),
  available: z.boolean().nullish(),
});

export const ShopifyProduct = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string(),
  handle: z.string(),
  body_html: z.string().nullish(),
  product_type: z.string().nullish(),
  vendor: z.string().nullish(),
  images: z.array(ShopifyImage).default([]),
  variants: z.array(ShopifyVariant).default([]),
});
export type ShopifyProduct = z.infer<typeof ShopifyProduct>;

const FeedPage = z.object({ products: z.array(z.unknown()) });

/** A product row ready for the products table (before brand_id is attached). */
export type CatalogProduct = {
  source: "shopify" | "page";
  external_id: string;
  title: string;
  description: string | null;
  url: string | null;
  price: number | null;
  compare_at_price: number | null;
  currency: string | null;
  available: boolean;
  image_urls: string[];
};

function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

/** Photo URLs in Shopify's display order; position 1 is normally the main photo (T3). */
export function orderedPhotoUrls(product: ShopifyProduct): string[] {
  return [...product.images]
    .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER))
    .map((image) => image.src);
}

/** The photo an ad is built from: the first in display order, or null when there is none. */
export function pickPhoto(imageUrls: string[]): string | null {
  return imageUrls[0] ?? null;
}

/** A real sale exists when the store lists a compare-at price above the price (T3). */
export function isOnSale(price: number | null, compareAtPrice: number | null): boolean {
  return price !== null && compareAtPrice !== null && compareAtPrice > price;
}

// Feed items that aren't merchandise and must never be advertised: warranties and shipping
// insurance added by apps (Extend, Route, Seel…), gift cards, services and fees. The 5-store run
// found Mejuri's only in-stock items were 4 "Extend Protection Plan" products and a gift card.
// Kept narrow on purpose: Mulberry, Route and Corso are also real brand names, so an app vendor
// only counts together with a protection/insurance type or title.
const NOT_MERCHANDISE_TYPES = /^(services?|gift ?cards?|.*protection plan.*|.*warranty.*|.*insurance.*|shipping protection|fees?|donations?)$/i;
const PROTECTION_APP_VENDORS = /^(extend|route|seel|navidium|clyde|mulberry|corso|redo|shipinsure|onward)$/i;
const PROTECTION_WORDS = /\b(protection|warranty|insurance|insure|guarantee|shipping)\b/i;
const NOT_MERCHANDISE_TITLES =
  /\b(e-?gift ?cards?|gift ?cards?(?!\s*(holder|case|wallet|sleeve|organi[sz]er))|protection plans?|extended warranty|warranty (plan|extension)|shipping (protection|insurance)|package protection|service fee|repair fee|(piercing|styling|consultation|fitting) appointment|check-?up appointment)\b/i;

/** False for warranties, shipping insurance, gift cards, services and fees (test: isMerchandise). */
export function isMerchandise(product: Pick<ShopifyProduct, "title" | "product_type" | "vendor">): boolean {
  const type = product.product_type?.trim() ?? "";
  if (type && NOT_MERCHANDISE_TYPES.test(type)) return false;
  if (product.vendor && PROTECTION_APP_VENDORS.test(product.vendor.trim()) && PROTECTION_WORDS.test(`${type} ${product.title}`)) return false;
  return !NOT_MERCHANDISE_TITLES.test(product.title);
}

/** Maps one feed product to a row, or null when it has no photo or isn't merchandise (we can't advertise it). */
export function toCatalogProduct(storeUrl: string, product: ShopifyProduct): CatalogProduct | null {
  if (!isMerchandise(product)) return null;
  const imageUrls = orderedPhotoUrls(product);
  if (imageUrls.length === 0) return null;
  const prices = product.variants.map((v) => toNumber(v.price)).filter((n): n is number => n !== null);
  const price = prices.length ? Math.min(...prices) : null;
  const compares = product.variants.map((v) => toNumber(v.compare_at_price)).filter((n): n is number => n !== null);
  const compareAt = compares.length ? Math.max(...compares) : null;
  return {
    source: "shopify",
    external_id: String(product.id),
    title: product.title,
    description: stripHtml(product.body_html),
    url: `${storeUrl}/products/${product.handle}`,
    price,
    compare_at_price: isOnSale(price, compareAt) ? compareAt : null,
    currency: null,
    available: product.variants.length === 0 || product.variants.some((v) => v.available !== false),
    image_urls: imageUrls,
  };
}

/** Parses one feed page; malformed products are skipped, not fatal. */
export function parseFeedPage(storeUrl: string, body: unknown): { products: CatalogProduct[]; rawCount: number } {
  const page = FeedPage.parse(body);
  const products: CatalogProduct[] = [];
  for (const raw of page.products) {
    const parsed = ShopifyProduct.safeParse(raw);
    if (!parsed.success) continue;
    const row = toCatalogProduct(storeUrl, parsed.data);
    if (row) products.push(row);
  }
  return { products, rawCount: page.products.length };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPage(storeUrl: string, page: number): Promise<unknown> {
  const url = `${storeUrl}/products.json?limit=${PAGE_SIZE}&page=${page}`;
  for (let attempt = 0; ; attempt++) {
    const response = await fetchUntrusted(url, 15_000);
    if (response.status === 429 && attempt < BACKOFF_MS.length) {
      await response.body?.cancel();
      await sleep(BACKOFF_MS[attempt]);
      continue;
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (response.status === 429) {
      throw new ExternalServiceError("shopify", "rate_limited", "The store kept rate-limiting the catalog feed", true);
    }
    if (!response.ok || !contentType.includes("json")) {
      await response.body?.cancel();
      throw new ExternalServiceError(
        "shopify",
        "no_feed",
        `The store has no public catalog feed (HTTP ${response.status}, ${contentType.split(";")[0] || "no content type"})`,
      );
    }
    return readJson(response, MAX_PAGE_BYTES);
  }
}

/**
 * The addresses to try for a store's feed. `store_url` is the canonical key without "www." (so
 * "loopycases.com" and "www.loopycases.com" are one brand), but some stores only serve the feed on
 * one of the two hosts: mejuri.com/products.json is 404 while www.mejuri.com/products.json works,
 * and the bare domain doesn't redirect. So we try www first (most Shopify stores use it), then bare.
 */
export function feedOrigins(storeUrl: string): string[] {
  const { hostname } = new URL(storeUrl);
  const bare = hostname.replace(/^www\./, "");
  return [`https://www.${bare}`, `https://${bare}`];
}

/** Any failure reading a feed page as an ExternalServiceError, so research can fall back to product pages. */
function asFeedError(error: unknown): ExternalServiceError {
  if (error instanceof ExternalServiceError) return error;
  return new ExternalServiceError("shopify", "bad_feed", `The store's catalog feed couldn't be read (${error instanceof Error ? error.message : String(error)})`.slice(0, 300));
}

/**
 * Reads the whole catalog, page by page, until a short page or MAX_PAGES, from the first origin in
 * feedOrigins() whose first page reads. Any failure on an origin's first page (no feed, a network
 * error, a body that isn't a feed) moves on to the next origin; after the last one it throws an
 * ExternalServiceError (Gymshark 403, Ruggable 404), so the research service switches to product
 * pages. A later page that fails ends the catalog there: the pages already read are kept.
 */
export async function fetchCatalog(
  storeUrl: string,
  fetchPageImpl: (origin: string, page: number) => Promise<unknown> = fetchPage,
): Promise<{ products: CatalogProduct[]; pages: number; origin: string }> {
  let lastError: ExternalServiceError | undefined;
  for (const origin of feedOrigins(storeUrl)) {
    let first: ReturnType<typeof parseFeedPage>;
    try {
      first = parseFeedPage(origin, await fetchPageImpl(origin, 1));
    } catch (error) {
      // Untyped failures (a body that isn't a feed, malformed JSON, or a bug in our parsing) are
      // logged, since research quietly falls back to product pages.
      if (!(error instanceof ExternalServiceError)) console.error("[shopify] feed page 1 failed", origin, error);
      lastError = asFeedError(error);
      continue;
    }
    const products = [...first.products];
    let pages = 1;
    let rawCount = first.rawCount;
    while (rawCount === PAGE_SIZE && pages < MAX_PAGES) {
      try {
        const next = parseFeedPage(origin, await fetchPageImpl(origin, pages + 1));
        products.push(...next.products);
        rawCount = next.rawCount;
        pages++;
      } catch (error) {
        console.error(`[shopify] feed page ${pages + 1} failed; keeping ${pages} page(s)`, origin, error);
        break;
      }
    }
    return { products, pages, origin };
  }
  throw lastError;
}

/** One cheap request per origin to see whether a store serves its feed from wherever this code runs. */
export async function probeFeed(storeUrl: string): Promise<{ store: string; origin: string | null; status: number | null; feed: boolean; error?: string }> {
  let last: { status: number | null; error?: string } = { status: null };
  for (const origin of feedOrigins(storeUrl)) {
    try {
      const response = await fetchUntrusted(`${origin}/products.json?limit=1`, 15_000);
      const feed = response.ok && (response.headers.get("content-type") ?? "").includes("json");
      await response.body?.cancel();
      if (feed) return { store: storeUrl, origin, status: response.status, feed };
      last = { status: response.status };
    } catch (error) {
      last = { status: null, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { store: storeUrl, origin: null, feed: false, ...last };
}
