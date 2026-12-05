// Test cases 14, 15 and 34 (Technical Design section 8). Outside services are replaced by the real
// responses saved in probes T3–T5; the database and Storage are the local Supabase.
import { afterAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { BrandingProfile, ProductProfile } from "@mendable/firecrawl-js";
import loopyFeed from "../fixtures/shopify-loopycases-page1.json";
import loopyHome from "../fixtures/firecrawl-loopycases-home.json";
import ruggableHome from "../fixtures/firecrawl-ruggable-home.json";
import ruggableProduct from "../fixtures/firecrawl-ruggable-product.json";
import type { Db } from "@/server/db";
import { ExternalServiceError, PreconditionError, RateLimitError } from "@/lib/errors";
import { parseFeedPage } from "@/server/clients/shopify";
import { toBrandingResult, toCatalogProductFromPage } from "@/server/clients/firecrawl";
import { researchStore, type ResearchDeps } from "@/server/services/research";
import { startBrand } from "@/server/services/brand";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { assetsRepo } from "@/server/repositories/assets";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

const tag = () => crypto.randomUUID().slice(0, 8);
const pngLogo = sharp({ create: { width: 40, height: 20, channels: 3, background: "#8FE8B3" } }).png().toBuffer();

const baseDeps = (overrides: Partial<ResearchDeps>): ResearchDeps => ({
  db,
  fetchCatalog: async (storeUrl) => ({ products: parseFeedPage(storeUrl, loopyFeed).products, pages: 1, origin: storeUrl }),
  getBranding: async () => toBrandingResult({ branding: loopyHome.branding as unknown as BrandingProfile, markdown: loopyHome.markdown }),
  readProduct: async () => null,
  fetchBytes: async () => ({ bytes: await pngLogo, contentType: "image/png" }),
  inferVoice: async () => ({
    name: "Loopy Cases",
    voice: "playful, giftable, a little extra",
    valueProp: "cases you'll want to show off",
    audience: "Gen Z and millennial women who treat a case as an accessory",
  }),
  ...overrides,
});

describe("researchStore with a Shopify feed (14)", () => {
  it("saves the catalog, the brand kit and the logo, then waits for confirmation", async () => {
    const { brand } = await startBrand(`https://loopy-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    const summary = await researchStore(brand.id, baseDeps({}));

    expect(summary).toMatchObject({ productSource: "shopify", productCount: 25, logoFound: true, needsProductLinks: false });
    const saved = await brandsRepo(db).getById(brand.id);
    expect(saved.research_status).toBe("needs_confirmation");
    expect(saved.voice).toBe("playful, giftable, a little extra");
    expect(saved.colors).toEqual(expect.arrayContaining([{ role: "primary", hex: "#8FE8B3" }]));
    expect(saved.logo_asset_id).not.toBeNull();
    const [logo] = await assetsRepo(db).listByBrand(brand.id, "logo");
    expect(logo.storage_path).toBe(`${brand.id}/logo.png`);
    expect(await productsRepo(db).countByBrand(brand.id)).toBe(25);
  });

  it("researching again fills only empty brand kit fields and keeps the uploaded heading font (F7)", async () => {
    const { brand } = await startBrand(`https://again-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    await researchStore(brand.id, baseDeps({}));
    const fontId = crypto.randomUUID();
    await brandsRepo(db).update(brand.id, {
      voice: "edited by me",
      colors: ["#123456"],
      audience: null,
      fonts: { heading: "My Font", body: null, headingAssetId: fontId },
    });

    await researchStore(brand.id, baseDeps({}));
    const saved = await brandsRepo(db).getById(brand.id);
    expect(saved.voice).toBe("edited by me");
    expect(saved.colors).toEqual(["#123456"]);
    expect(saved.audience).toBe("Gen Z and millennial women who treat a case as an accessory");
    expect(saved.fonts).toMatchObject({ heading: "My Font", headingAssetId: fontId });
    expect((saved.fonts as { body: string | null }).body).not.toBeNull();
  });

  it("an edit saved while research runs isn't overwritten, and a long stored font stack doesn't drop the uploaded font", async () => {
    const { brand } = await startBrand(`https://during-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    await researchStore(brand.id, baseDeps({}));
    const fontId = crypto.randomUUID();
    const longStack = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    await brandsRepo(db).update(brand.id, { voice: null, fonts: { heading: "My Font", body: longStack, headingAssetId: fontId } });

    await researchStore(
      brand.id,
      baseDeps({
        // The user edits the voice in another tab while research is still running.
        inferVoice: async () => {
          await brandsRepo(db).update(brand.id, { voice: "edited during research" });
          return { name: "Loopy Cases", voice: "researched voice", valueProp: "v", audience: "a" };
        },
      }),
    );
    const saved = await brandsRepo(db).getById(brand.id);
    expect(saved.voice).toBe("edited during research");
    expect(saved.fonts).toMatchObject({ heading: "My Font", body: "-apple-system", headingAssetId: fontId });
  });

  it("saves one font name from Firecrawl's CSS stacks, not the whole stack (PR B review 2 #5)", async () => {
    const { brand } = await startBrand(`https://stack-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    const branding = { ...loopyHome.branding, typography: { fontFamilies: { heading: '"Helvetica Neue", Helvetica, Arial, sans-serif', primary: "Roboto, Arial, sans-serif" } } };
    await researchStore(brand.id, baseDeps({ getBranding: async () => toBrandingResult({ branding: branding as unknown as BrandingProfile, markdown: loopyHome.markdown }) }));
    expect((await brandsRepo(db).getById(brand.id)).fonts).toMatchObject({ heading: "Helvetica Neue", body: "Roboto" });
  });

  it("a logo removed while research runs stays removed", async () => {
    const { brand } = await startBrand(`https://nologo-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    await researchStore(brand.id, baseDeps({}));
    await researchStore(
      brand.id,
      baseDeps({
        inferVoice: async () => {
          await brandsRepo(db).update(brand.id, { logo_asset_id: null });
          return { name: "Loopy Cases", voice: "v", valueProp: "v", audience: "a" };
        },
      }),
    );
    expect((await brandsRepo(db).getById(brand.id)).logo_asset_id).toBeNull();
  });

  it("degrades when Firecrawl fails: products saved, brand kit fields empty to fill in", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { brand } = await startBrand(`https://nobrand-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    const summary = await researchStore(
      brand.id,
      baseDeps({
        getBranding: async () => {
          throw new ExternalServiceError("firecrawl", "scrape_failed", "timeout", true);
        },
        inferVoice: async () => {
          throw new Error("no text to read");
        },
      }),
    );
    expect(summary).toMatchObject({ brandingFailed: true, productCount: 25, logoFound: false });
    const saved = await brandsRepo(db).getById(brand.id);
    expect(saved.research_status).toBe("needs_confirmation");
    expect(saved.voice).toBeNull();
    // The reason is logged, so a failed homepage read can be explained later (Q3, Death Wish 12-05).
    expect(logged.mock.calls.some(([tag, url, reason]) => tag === "[research] homepage read failed" && url === brand.store_url && String(reason).includes("timeout"))).toBe(true);
    logged.mockRestore();
  });
});

describe("researchStore without a feed (15)", () => {
  it("reads product pages linked from the homepage and saves them with source = page", async () => {
    const { brand } = await startBrand(`https://ruggable-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    const visited: string[] = [];
    const summary = await researchStore(
      brand.id,
      baseDeps({
        fetchCatalog: async () => {
          throw new ExternalServiceError("shopify", "no_feed", "HTTP 404");
        },
        getBranding: async () =>
          toBrandingResult({
            branding: ruggableHome.branding as unknown as BrandingProfile,
            // Links in the fixture point at ruggable.com; rewrite them to this test's store host.
            markdown: ruggableHome.markdown.replaceAll("https://ruggable.com", brand.store_url),
          }),
        readProduct: async (url) => {
          visited.push(url);
          const row = toCatalogProductFromPage(url, ruggableProduct.product as unknown as ProductProfile);
          return row && { ...row, external_id: url, url };
        },
      }),
    );
    expect(visited.length).toBeGreaterThan(0);
    expect(visited.length).toBeLessThanOrEqual(10);
    expect(summary.productSource).toBe("page");
    const products = await productsRepo(db).listByBrand(brand.id);
    expect(products.length).toBe(visited.length);
    expect(products.every((p) => p.source === "page")).toBe(true);
    expect(summary.logoFound).toBe(true); // Ruggable's inline SVG logo, converted to PNG
  });

  it("asks for product links when neither the feed nor product pages work", async () => {
    const { brand } = await startBrand(`https://blocked-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    const summary = await researchStore(
      brand.id,
      baseDeps({
        fetchCatalog: async () => {
          throw new ExternalServiceError("shopify", "no_feed", "HTTP 403");
        },
        getBranding: async () => toBrandingResult({ branding: undefined, markdown: "" }),
      }),
    );
    expect(summary).toMatchObject({ productSource: "none", productCount: 0, needsProductLinks: true });
  });
});

describe("new-store limit (34)", () => {
  it("refuses a new store over the hourly limit, but pasting an existing store still opens it", async () => {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const already = await brandsRepo(db).countCreatedSince(since);
    const limit = already + 1;

    const first = await startBrand(`https://limit-${tag()}.example`, { db, limitPerHour: limit });
    created.push(first.brand.id);
    expect(first.existed).toBe(false);

    await expect(startBrand(`https://limit-${tag()}.example`, { db, limitPerHour: limit })).rejects.toBeInstanceOf(RateLimitError);

    const again = await startBrand(`www.${new URL(first.brand.store_url).hostname}/products/x`, { db, limitPerHour: limit });
    expect(again).toMatchObject({ existed: true });
    expect(again.brand.id).toBe(first.brand.id);
  });
});

describe("research claim (gap PR F)", () => {
  it("a second research of the same store while one runs is refused, and the claim is released after", async () => {
    const { brand } = await startBrand(`https://claim-${tag()}.example`, { db, limitPerHour: 10_000 });
    created.push(brand.id);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = baseDeps({
      getBranding: async () => {
        await gate;
        return toBrandingResult({ branding: loopyHome.branding as unknown as BrandingProfile, markdown: loopyHome.markdown });
      },
    });
    const first = researchStore(brand.id, slow);
    await new Promise((r) => setTimeout(r, 200));
    await expect(researchStore(brand.id, baseDeps({}))).rejects.toBeInstanceOf(PreconditionError);
    release();
    await first;
    await expect(researchStore(brand.id, baseDeps({}))).resolves.toMatchObject({ productSource: "shopify" });
  });
});

describe("researchStore failure", () => {
  it("marks the brand failed instead of leaving it researching", async () => {
    const { brand } = await startBrand(`fail-${tag()}.example`, { db, limitPerHour: 1000 });
    created.push(brand.id);
    const boom = new Error("database hiccup");
    await expect(researchStore(brand.id, baseDeps({ fetchCatalog: async () => Promise.reject(boom) }))).rejects.toBe(boom);
    expect((await brandsRepo(db).getById(brand.id)).research_status).toBe("failed");
  });
});
