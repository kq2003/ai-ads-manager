// Brand kit (PR 5): saveBrandKit, updateBrandKit, uploadAsset and getBrandKit against the local
// Supabase (database + Storage).
import { afterAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { Db } from "@/server/db";
import { ValidationError } from "@/lib/errors";
import { BrandKitInput, type BrandKitInput as BrandKitInputType } from "@/lib/brand-kit";
import { getBrandKit, logoColors, saveBrandKit, updateBrandKit, uploadAsset } from "@/server/services/brand";
import { researchAgain, suggestBrandField } from "@/server/services/research";
import { parseFeedPage } from "@/server/clients/shopify";
import loopyFeed from "../fixtures/shopify-loopycases-page1.json";
import { brandsRepo } from "@/server/repositories/brands";
import { storageClient } from "@/server/clients/storage";
import { secretClient } from "./supabase";

const db = secretClient() as unknown as Db;
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

async function newBrand(status = "needs_confirmation") {
  const brand = await brandsRepo(db).insert({
    store_url: `https://kit-${crypto.randomUUID().slice(0, 8)}.example`,
    research_status: status,
    name: "Loopy Cases",
    colors: ["#8FE8B3", "#FFFFFF"],
    fonts: { heading: "Exo2", body: "Roboto" },
  });
  created.push(brand.id);
  return brand;
}

const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#FDDFEA" } }).png().toBuffer();

const kitInput = (overrides: Partial<BrandKitInputType> = {}): BrandKitInputType => ({
  name: "Loopy Cases",
  logoAssetId: null,
  colors: ["8fe8b3", "#fddfea"],
  fonts: { heading: "Exo2", body: "Roboto" },
  voice: "playful, giftable",
  valueProp: "cases you'll want to show off",
  audience: "",
  ...overrides,
});

describe("saveBrandKit", () => {
  it("stores the edits, normalizes colors and marks the brand ready", async () => {
    const brand = await newBrand();
    const kit = await saveBrandKit(brand.id, BrandKitInput.parse(kitInput()), db);
    expect(kit.researchStatus).toBe("ready");
    expect(kit.colors).toEqual(["#8FE8B3", "#FDDFEA"]);
    expect(kit.audience).toBeNull();
    expect(kit.voice).toBe("playful, giftable");
  });

  it("refuses while research is still running", async () => {
    const brand = await newBrand("researching");
    await expect(saveBrandKit(brand.id, BrandKitInput.parse(kitInput()), db)).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses a logo that belongs to another brand", async () => {
    const [mine, other] = await Promise.all([newBrand(), newBrand()]);
    const logo = await uploadAsset(other.id, "logo", { name: "logo.png", type: "image/png", bytes: await png(200, 100) }, db);
    await expect(saveBrandKit(mine.id, BrandKitInput.parse(kitInput({ logoAssetId: logo.id })), db)).rejects.toThrow(/another brand/);
  });

  it("rejects colors that aren't 6-digit hex (zod at the API layer)", () => {
    expect(BrandKitInput.safeParse(kitInput({ colors: ["red"] })).success).toBe(false);
  });
});

describe("updateBrandKit (agent, from chat)", () => {
  it("changes only the given fields and keeps the status", async () => {
    const brand = await newBrand();
    const kit = await updateBrandKit(brand.id, { voice: "bold, loud" }, db);
    expect(kit.voice).toBe("bold, loud");
    expect(kit.colors).toEqual(["#8FE8B3", "#FFFFFF"]);
    expect(kit.researchStatus).toBe("needs_confirmation");
  });

  it("refuses an empty change", async () => {
    const brand = await newBrand();
    await expect(updateBrandKit(brand.id, {}, db)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("uploadAsset", () => {
  it("stores a logo as PNG (downscaled to 1200×600 at most) and lists it on the brand kit with a signed URL", async () => {
    const brand = await newBrand();
    const logo = await uploadAsset(brand.id, "logo", { name: "big.png", type: "image/png", bytes: await png(3000, 1000) }, db);
    const stored = await sharp(await storageClient(db).download("assets", (await db.from("assets").select("storage_path").eq("id", logo.id).single()).data!.storage_path)).metadata();
    expect(stored.format).toBe("png");
    expect(stored.width).toBe(1200);
    const kit = await getBrandKit(brand.id, db);
    expect(kit.logos.map((l) => l.id)).toContain(logo.id);
    expect(kit.logos.find((l) => l.id === logo.id)?.url).toMatch(/^http/);
  });

  it("converts an SVG logo to PNG", async () => {
    const brand = await newBrand();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40" fill="#000"/></svg>');
    const logo = await uploadAsset(brand.id, "logo", { name: "logo.svg", type: "image/svg+xml", bytes: svg }, db);
    expect(logo.kind).toBe("logo");
  });

  it("stores a font file as it is and the brand kit can use it for headlines", async () => {
    const brand = await newBrand();
    const font = await uploadAsset(brand.id, "font", { name: "Brand-Bold.woff", type: "font/woff", bytes: Buffer.from("wOFF fake font") }, db);
    const kit = await saveBrandKit(
      brand.id,
      BrandKitInput.parse(kitInput({ fonts: { heading: "Brand", body: "Roboto", headingAssetId: font.id } })),
      db,
    );
    expect(kit.fonts.headingAssetId).toBe(font.id);
    expect(kit.fontFiles.map((f) => f.id)).toContain(font.id);
    expect(kit.fontFiles.find((f) => f.id === font.id)?.fileName).toMatch(/\.woff$/);
  });

  it("refuses files over 4 MB, empty files and wrong types", async () => {
    const brand = await newBrand();
    const big = Buffer.alloc(4 * 1024 * 1024 + 1);
    await expect(uploadAsset(brand.id, "logo", { name: "a.png", type: "image/png", bytes: big }, db)).rejects.toThrow(/4 MB/);
    await expect(uploadAsset(brand.id, "logo", { name: "a.png", type: "image/png", bytes: Buffer.alloc(0) }, db)).rejects.toThrow(/empty/);
    await expect(uploadAsset(brand.id, "logo", { name: "a.gif", type: "image/gif", bytes: Buffer.from("GIF") }, db)).rejects.toThrow(/PNG/);
    await expect(uploadAsset(brand.id, "font", { name: "a.exe", type: "application/octet-stream", bytes: Buffer.from("MZ") }, db)).rejects.toThrow(/WOFF/);
  });
});

describe("getBrandKit colors", () => {
  it("reads research's { hex, role } colors and saved hex strings alike", async () => {
    const brand = await newBrand();
    await brandsRepo(db).update(brand.id, { colors: [{ hex: "#8fe8b3", role: "primary" }, { hex: "#FDDFEA", role: "secondary" }, "#000000"] });
    expect((await getBrandKit(brand.id, db)).colors).toEqual(["#8FE8B3", "#FDDFEA", "#000000"]);
  });
});

describe("12-02 brand kit fixes and features", () => {
  it("updateBrandKit merges fonts instead of blanking the text font or the uploaded headline font", async () => {
    const brand = await newBrand();
    const font = await uploadAsset(brand.id, "font", { name: "Brand-Bold.woff", type: "font/woff", bytes: Buffer.from("wOFF") }, db);
    await brandsRepo(db).update(brand.id, { fonts: { heading: "Exo2", body: "Roboto", headingAssetId: font.id } });
    const kit = await updateBrandKit(brand.id, { fonts: { heading: "Futura" } }, db);
    expect(kit.fonts).toEqual({ heading: "Futura", body: "Roboto", headingAssetId: font.id });
  });

  it("shows uploads by their original file name", async () => {
    const brand = await newBrand();
    await uploadAsset(brand.id, "font", { name: "Brand-Bold.woff", type: "font/woff", bytes: Buffer.from("wOFF") }, db);
    expect((await getBrandKit(brand.id, db)).fontFiles.map((f) => f.fileName)).toEqual(["Brand-Bold.woff"]);
  });

  it("reads a long font stack from research as its first family", async () => {
    const brand = await brandsRepo(db).insert({
      store_url: `https://stack-${crypto.randomUUID().slice(0, 8)}.example`,
      research_status: "needs_confirmation",
      fonts: { heading: '"Helvetica Neue", Helvetica, Arial, "Segoe UI", Roboto, sans-serif', body: "Roboto" },
    });
    created.push(brand.id);
    expect((await getBrandKit(brand.id, db)).fonts).toMatchObject({ heading: "Helvetica Neue", body: "Roboto" });
  });

  it("suggests the logo's most common colors", async () => {
    const brand = await newBrand();
    const half = await sharp({ create: { width: 100, height: 50, channels: 3, background: "#8FE8B3" } })
      .composite([{ input: await sharp({ create: { width: 50, height: 50, channels: 3, background: "#1B3A6B" } }).png().toBuffer(), left: 0, top: 0 }])
      .png()
      .toBuffer();
    const logo = await uploadAsset(brand.id, "logo", { name: "logo.png", type: "image/png", bytes: half }, db);
    const colors = await logoColors(brand.id, logo.id, db);
    expect(colors).toHaveLength(2);
    const near = (hex: string, target: string) => [1, 3, 5].every((i) => Math.abs(parseInt(hex.slice(i, i + 2), 16) - parseInt(target.slice(i, i + 2), 16)) <= 8);
    expect(colors.some((c) => near(c, "#8FE8B3"))).toBe(true);
    expect(colors.some((c) => near(c, "#1B3A6B"))).toBe(true);
  });

  it("Suggest with AI writes one field from the saved homepage text and avoids the current value", async () => {
    const brand = await newBrand();
    await brandsRepo(db).update(brand.id, { homepage_text: "Loopy makes phone cases with a built-in loop grip." });
    let prompt = "";
    const value = await suggestBrandField(brand.id, "voice", "playful", {
      db,
      write: async (args) => {
        prompt = args.prompt;
        return "bold, cheeky";
      },
    });
    expect(value).toBe("bold, cheeky");
    expect(prompt).toContain("built-in loop grip");
    expect(prompt).toContain('The current value is "playful"');
  });

  it("Research again refreshes the catalog but keeps the confirmed brand kit and its status", async () => {
    const brand = await newBrand("ready");
    await brandsRepo(db).update(brand.id, { voice: "my edited voice" });
    const summary = await researchAgain(brand.id, {
      db,
      fetchCatalog: async (storeUrl) => ({ products: parseFeedPage(storeUrl, loopyFeed).products, pages: 1, origin: storeUrl }),
      getBranding: async () => Promise.reject(new Error("no branding in this test")),
      fetchCurrency: async () => "USD",
      readProduct: async () => null,
      fetchBytes: async () => ({ bytes: Buffer.alloc(0), contentType: "image/png" }),
      inferVoice: async () => {
        throw new Error("research again must not rewrite the voice");
      },
    });
    expect(summary.productCount).toBeGreaterThan(0);
    const after = await brandsRepo(db).getById(brand.id);
    expect([after.voice, after.research_status, after.currency]).toEqual(["my edited voice", "ready", "USD"]);
  });
});
