// Test cases 2, 3, 4 and 5 (Technical Design section 8), on trimmed real feed responses from probe T3.
import { describe, expect, it } from "vitest";
import loopy from "../../../tests/fixtures/shopify-loopycases-page1.json";
import brooklinen from "../../../tests/fixtures/shopify-brooklinen-mixed.json";
import { ExternalServiceError } from "@/lib/errors";
import { feedOrigins, fetchCatalog, isOnSale, PAGE_SIZE, parseFeedPage, pickPhoto, MAX_PAGES } from "./shopify";

const STORE = "https://loopycases.com";

describe("parseFeedPage (2)", () => {
  it("maps Loopy's products to rows with photos, prices and product URLs", () => {
    const { products, rawCount } = parseFeedPage(STORE, loopy);
    expect(rawCount).toBe(25);
    expect(products).toHaveLength(25);
    const first = products[0];
    expect(first.source).toBe("shopify");
    expect(first.title).toBe(loopy.products[0].title);
    expect(first.url).toBe(`${STORE}/products/${loopy.products[0].handle}`);
    expect(first.image_urls[0]).toMatch(/^https:\/\/cdn\.shopify\.com\//);
    expect(first.price).toBeGreaterThan(0);
    expect(first.description).not.toMatch(/<[a-z]/i);
  });

  it("skips products with no photo (Brooklinen has some)", () => {
    const { products, rawCount } = parseFeedPage("https://brooklinen.com", brooklinen);
    expect(rawCount).toBe(8);
    expect(products).toHaveLength(4);
    expect(products.every((p) => p.image_urls.length > 0)).toBe(true);
  });
});

const page = (n: number) => ({ products: Array.from({ length: n }, () => loopy.products[0]) });

describe("fetchCatalog paging (3)", () => {

  it("stops at the first short page", async () => {
    const calls: number[] = [];
    const result = await fetchCatalog(STORE, async (_store, p) => {
      calls.push(p);
      return p === 1 ? page(PAGE_SIZE) : page(10);
    });
    expect(calls).toEqual([1, 2]);
    expect(result.pages).toBe(2);
    expect(result.products).toHaveLength(PAGE_SIZE + 10);
  });

  it("stops at MAX_PAGES even when every page is full", async () => {
    const result = await fetchCatalog(STORE, async () => page(PAGE_SIZE));
    expect(result.pages).toBe(MAX_PAGES);
  });
});

describe("feed origins (www vs bare host)", () => {
  it("tries www first, then the bare host", () => {
    expect(feedOrigins("https://mejuri.com")).toEqual(["https://www.mejuri.com", "https://mejuri.com"]);
  });

  it("falls back to the bare host when www has no feed, and builds product URLs from the origin that worked", async () => {
    const tried: string[] = [];
    const result = await fetchCatalog("https://loopycases.com", async (origin, p) => {
      tried.push(`${origin}#${p}`);
      if (origin.startsWith("https://www.")) throw new ExternalServiceError("shopify", "no_feed", "HTTP 404");
      return page(3);
    });
    expect(tried).toEqual(["https://www.loopycases.com#1", "https://loopycases.com#1"]);
    expect(result.origin).toBe("https://loopycases.com");
    expect(result.products[0].url).toMatch(/^https:\/\/loopycases\.com\/products\//);
  });

  it("throws no_feed when neither origin serves the feed", async () => {
    await expect(
      fetchCatalog("https://ruggable.com", async () => {
        throw new ExternalServiceError("shopify", "no_feed", "HTTP 404");
      }),
    ).rejects.toMatchObject({ reason: "no_feed" });
  });
});

describe("pickPhoto (4)", () => {
  it("returns the first photo in display order", () => {
    expect(pickPhoto(["a.jpg", "b.jpg"])).toBe("a.jpg");
  });
  it("returns null when there is none", () => {
    expect(pickPhoto([])).toBeNull();
  });
});

describe("isOnSale (5)", () => {
  it("is a sale only when compare-at is above the price", () => {
    expect(isOnSale(39.99, 49.99)).toBe(true);
    expect(isOnSale(39.99, 39.99)).toBe(false);
    expect(isOnSale(39.99, null)).toBe(false);
    expect(isOnSale(null, 49.99)).toBe(false);
  });
});

describe("fetchCurrency", () => {
  const respond = (status: number, body = "") => Promise.resolve(new Response(body, { status }));
  it("reads meta.json, falls back to cart.js, and returns null when neither answers", async () => {
    const { fetchCurrency } = await import("./shopify");
    expect(await fetchCurrency("https://mejuri.com", (url) => (url.endsWith("/meta.json") ? respond(200, '{"currency":"CAD"}') : respond(404)))).toBe("CAD");
    expect(await fetchCurrency("https://ridge.com", (url) => (url.endsWith("/cart.js") ? respond(200, '{"token":"x","currency":"USD"}') : respond(403)))).toBe("USD");
    expect(await fetchCurrency("https://x.example", () => respond(404))).toBeNull();
  });
});
