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

/** Maps one feed product to a row, or null when it has no photo (we can't advertise it). */
export function toCatalogProduct(storeUrl: string, product: ShopifyProduct): CatalogProduct | null {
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
 * Reads the whole catalog, page by page, until a short page or MAX_PAGES. Throws
 * ExternalServiceError("shopify", "no_feed") when the store doesn't serve the feed (Gymshark 403,
 * Ruggable 404), so the research service can switch to product pages.
 */
export async function fetchCatalog(
  storeUrl: string,
  fetchPageImpl: (storeUrl: string, page: number) => Promise<unknown> = fetchPage,
): Promise<{ products: CatalogProduct[]; pages: number }> {
  const products: CatalogProduct[] = [];
  let pages = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { products: rows, rawCount } = parseFeedPage(storeUrl, await fetchPageImpl(storeUrl, page));
    pages = page;
    products.push(...rows);
    if (rawCount < PAGE_SIZE) break;
  }
  return { products, pages };
}

/** One cheap request to see whether a store serves its feed from wherever this code runs. */
export async function probeFeed(storeUrl: string): Promise<{ store: string; status: number | null; feed: boolean; error?: string }> {
  try {
    const response = await fetchUntrusted(`${storeUrl}/products.json?limit=1`, 15_000);
    const feed = response.ok && (response.headers.get("content-type") ?? "").includes("json");
    await response.body?.cancel();
    return { store: storeUrl, status: response.status, feed };
  } catch (error) {
    return { store: storeUrl, status: null, feed: false, error: error instanceof Error ? error.message : String(error) };
  }
}
