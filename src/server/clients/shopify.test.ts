// Test cases 2, 3, 4 and 5 (Technical Design section 8), on trimmed real feed responses from probe T3.
import { describe, expect, it } from "vitest";
import loopy from "../../../tests/fixtures/shopify-loopycases-page1.json";
import brooklinen from "../../../tests/fixtures/shopify-brooklinen-mixed.json";
import { ExternalServiceError } from "@/lib/errors";
import { feedOrigins, fetchCatalog, isOnSale, PAGE_SIZE, parseFeedPage, pickPhoto, MAX_PAGES, isMerchandise } from "./shopify";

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

  it("falls back to the bare host when www fails at the network level, not only on no_feed (F8)", async () => {
    const result = await fetchCatalog("https://shop.example.com", async (origin) => {
      if (origin.startsWith("https://www.")) throw new ExternalServiceError("web", "fetch_failed", "DNS lookup failed");
      return page(3);
    });
    expect(result.origin).toBe("https://shop.example.com");
  });

  it("a body that isn't a feed is an ExternalServiceError, so research falls back to product pages (F9)", async () => {
    await expect(fetchCatalog("https://shop.example.com", async () => ({ error: "not found" }))).rejects.toBeInstanceOf(ExternalServiceError);
  });

  it("a later page that fails keeps the pages already read (F9)", async () => {
    const result = await fetchCatalog(STORE, async (_origin, p) => {
      if (p === 3) throw new ExternalServiceError("shopify", "rate_limited", "429", true);
      return page(PAGE_SIZE);
    });
    expect(result.pages).toBe(2);
    expect(result.products).toHaveLength(2 * PAGE_SIZE);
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

describe("isMerchandise (5-store run, Mejuri)", () => {
  it("skips warranties, gift cards, services and fees that Mejuri's feed lists as products", () => {
    expect(isMerchandise({ title: "Extend Protection Plan 2", product_type: "Extend Protection Plan", vendor: "Extend" })).toBe(false);
    expect(isMerchandise({ title: "Physical gift card [activated by cashier]", product_type: "Gift Card", vendor: "Mejuri" })).toBe(false);
    expect(isMerchandise({ title: "Piercing Appointment", product_type: "Service", vendor: "Mejuri" })).toBe(false);
    expect(isMerchandise({ title: "Repair/Service Fee", product_type: "", vendor: "Mejuri" })).toBe(false);
    expect(isMerchandise({ title: "Shipping Protection", product_type: "", vendor: "Route" })).toBe(false);
    expect(isMerchandise({ title: "Mulberry Protection", product_type: "", vendor: "Mulberry" })).toBe(false);
    expect(isMerchandise({ title: "Piercing Check-up Appointment", product_type: "", vendor: "Mejuri" })).toBe(false);
  });

  it("keeps real products, including ones with 'gift' or 'card' in a normal sense", () => {
    expect(isMerchandise({ title: "Interconnected Wave Pavé Diamond Ring", product_type: "Rings", vendor: "Mejuri" })).toBe(true);
    expect(isMerchandise({ title: "Lace Floral", product_type: "Phone Case", vendor: "Loopy" })).toBe(true);
    expect(isMerchandise({ title: "Gift Set: Mug + Beans", product_type: "Bundle", vendor: "Death Wish Coffee" })).toBe(true);
    expect(isMerchandise({ title: "Card Holder Wallet", product_type: "Wallet", vendor: "Ridge" })).toBe(true);
    // Review findings: real brands named like protection apps, and titles with those words.
    expect(isMerchandise({ title: "Bayswater Tote", product_type: "Bags", vendor: "Mulberry" })).toBe(true);
    expect(isMerchandise({ title: "Gift Card Holder", product_type: "Wallets", vendor: "Ridge" })).toBe(true);
    expect(isMerchandise({ title: "Lifetime Warranty Backpack", product_type: "Backpacks", vendor: "Acme" })).toBe(true);
    expect(isMerchandise({ title: "Appointment Planner 2027", product_type: "Stationery", vendor: "Paper Co" })).toBe(true);
  });
});
