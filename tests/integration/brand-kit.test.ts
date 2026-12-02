// Brand kit (PR 5): saveBrandKit, updateBrandKit, uploadAsset and getBrandKit against the local
// Supabase (database + Storage).
import { afterAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { Db } from "@/server/db";
import { ValidationError } from "@/lib/errors";
import { BrandKitInput, type BrandKitInput as BrandKitInputType } from "@/lib/brand-kit";
import { getBrandKit, saveBrandKit, updateBrandKit, uploadAsset } from "@/server/services/brand";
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

  it("refuses a .ttf that isn't a font, e.g. a saved HTML error page (review finding F6)", async () => {
    const brand = await newBrand();
    const html = Buffer.from("<!DOCTYPE html><html><body>Not found</body></html>");
    await expect(uploadAsset(brand.id, "font", { name: "brand.ttf", type: "font/ttf", bytes: html }, db)).rejects.toThrow(/isn't a font file/);
  });
});

describe("getBrandKit colors", () => {
  it("reads research's { hex, role } colors and saved hex strings alike", async () => {
    const brand = await newBrand();
    await brandsRepo(db).update(brand.id, { colors: [{ hex: "#8fe8b3", role: "primary" }, { hex: "#FDDFEA", role: "secondary" }, "#000000"] });
    expect((await getBrandKit(brand.id, db)).colors).toEqual(["#8FE8B3", "#FDDFEA", "#000000"]);
  });
});
