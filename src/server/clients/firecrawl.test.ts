// Mapping of Firecrawl responses saved in probes T4 and T5 (Technical Design section 8, part of 6 and 15).
import { describe, expect, it } from "vitest";
import loopyHome from "../../../tests/fixtures/firecrawl-loopycases-home.json";
import ruggableHome from "../../../tests/fixtures/firecrawl-ruggable-home.json";
import ruggableProduct from "../../../tests/fixtures/firecrawl-ruggable-product.json";
import type { BrandingProfile, ProductProfile } from "@mendable/firecrawl-js";
import { productLinks, RETRY_WAIT_MS, toBrandingResult, toCatalogProductFromPage, withOneRetry } from "./firecrawl";

describe("toBrandingResult", () => {
  it("keeps Loopy's real logo, its colors in role order, and font names", () => {
    const result = toBrandingResult({ branding: loopyHome.branding as unknown as BrandingProfile, markdown: loopyHome.markdown });
    expect(result.logoUrl).toMatch(/Loopy-logo/);
    expect(result.colors[0]).toEqual({ role: "primary", hex: "#8FE8B3" });
    expect(new Set(result.colors.map((c) => c.hex)).size).toBe(result.colors.length);
    expect(result.fonts).toEqual(expect.arrayContaining(["Roboto"]));
  });
});

describe("toCatalogProductFromPage", () => {
  it("maps Ruggable's product page to a product row", () => {
    const row = toCatalogProductFromPage(
      "https://ruggable.com/products/bow-tartan-red-rug",
      ruggableProduct.product as unknown as ProductProfile,
    );
    expect(row).not.toBeNull();
    expect(row!.source).toBe("page");
    expect(row!.title).toBe("Bow Tartan Red Flatwoven Rug");
    expect(row!.price).toBeGreaterThan(0);
    expect(row!.image_urls[0]).toMatch(/^https:\/\//);
  });

  it("returns null when the page has no product", () => {
    expect(toCatalogProductFromPage("https://ruggable.com/", null)).toBeNull();
  });
});

describe("productLinks", () => {
  it("finds same-store product links in Ruggable's homepage text", () => {
    const links = productLinks(ruggableHome.markdown, "https://ruggable.com", 10);
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.startsWith("https://ruggable.com/products/"))).toBe(true);
  });
});

// Q3 (Kai 12-05): Death Wish's homepage read failed twice in a row once; the retry now waits first.
describe("withOneRetry", () => {
  it("waits before the second attempt and returns its result", async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await withOneRetry("x", async () => (++calls === 1 ? Promise.reject(new Error("timeout")) : "ok"), async (ms) => void waits.push(ms));
    expect(result).toBe("ok");
    expect(waits).toEqual([RETRY_WAIT_MS]);
    expect(RETRY_WAIT_MS).toBeGreaterThanOrEqual(2000);
  });

  it("does not wait when the first attempt works, and reports two failures as a retryable error", async () => {
    const waits: number[] = [];
    expect(await withOneRetry("x", async () => "ok", async (ms) => void waits.push(ms))).toBe("ok");
    expect(waits).toEqual([]);
    await expect(withOneRetry("https://x.example", async () => Promise.reject(new Error("429")), async () => undefined)).rejects.toMatchObject({ reason: "scrape_failed", retryable: true });
  });
});
