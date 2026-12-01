import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { NotFoundError, RateLimitError, ValidationError } from "@/lib/errors";
import { normalizeStoreUrl } from "@/lib/url";
import {
  readColors,
  readFontName,
  type BrandFonts,
  FONT_EXTENSIONS,
  UPLOAD_TYPES,
  type AssetView,
  type BrandKit,
  type BrandKitPatch,
  type BrandKitValues,
  type UploadKind,
} from "@/lib/brand-kit";
import { LIMITS } from "../limits";
import { brandsRepo, type BrandRow } from "../repositories/brands";
import { assetsRepo, type AssetRow } from "../repositories/assets";
import { productsRepo } from "../repositories/products";
import { storageClient } from "../clients/storage";
import type { Db } from "../db";

// Brand service (Technical Design section 1.4): brands rows, the brand kit, research_status, uploads.

export type StartBrandResult = { brand: BrandRow; existed: boolean };

/**
 * Finds the brand for a pasted store URL, or creates it. Pasting a store that already exists opens it
 * (R4 #10) and doesn't count against the new-store limit; creating one does (R4 #9, test 34).
 */
export async function startBrand(
  input: string,
  opts: { db?: Db; limitPerHour?: number; now?: Date } = {},
): Promise<StartBrandResult> {
  let storeUrl: string;
  try {
    storeUrl = normalizeStoreUrl(input);
  } catch (error) {
    throw new ValidationError(`That doesn't look like a store URL: ${error instanceof Error ? error.message : input}`);
  }
  const brands = brandsRepo(opts.db);
  const existing = await brands.findByStoreUrl(storeUrl);
  if (existing) return { brand: existing, existed: true };

  const now = opts.now ?? new Date();
  const created = await brands.countCreatedSince(new Date(now.getTime() - 60 * 60 * 1000));
  if (created >= (opts.limitPerHour ?? LIMITS.newStoresPerHour)) {
    throw new RateLimitError("Too many new stores this hour; try again later or open an existing brand");
  }
  const brand = await brands.insert({ store_url: storeUrl, research_status: "researching" });
  return { brand, existed: false };
}

export async function listBrands(db?: Db): Promise<BrandRow[]> {
  return brandsRepo(db).list();
}

export async function getBrand(id: string, db?: Db): Promise<BrandRow> {
  return brandsRepo(db).getById(id);
}

/** The name the user uploaded (saved since 12-02); older rows fall back to the storage name. */
function fileName(asset: AssetRow): string | null {
  return asset.file_name ?? asset.storage_path.split("/").at(-1) ?? null;
}

/** Each field on its own, so one long or odd value doesn't blank both fonts. */
function readFonts(value: unknown): BrandFonts {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const assetId = typeof raw.headingAssetId === "string" && /^[0-9a-f-]{36}$/i.test(raw.headingAssetId) ? raw.headingAssetId : null;
  return { heading: readFontName(raw.heading), body: readFontName(raw.body), headingAssetId: assetId };
}

/**
 * "Add color" suggestions (Kai, 12-02): the logo's most common colors, found by shrinking it and
 * counting pixels by 5-bit color. Skips transparent pixels and near-duplicates.
 */
export async function logoColors(brandId: string, logoAssetId: string | null, db?: Db): Promise<string[]> {
  const brand = await brandsRepo(db).getById(brandId);
  const assetId = logoAssetId ?? brand.logo_asset_id;
  if (!assetId) return [];
  const asset = await assetsRepo(db).getById(assetId);
  if (asset.brand_id !== brandId || asset.kind !== "logo") throw new ValidationError("That logo belongs to another brand");
  const png = await storageClient(db).download("assets", asset.storage_path);
  const { data, info } = await sharp(png).resize(48, 48, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const counts = new Map<string, number>();
  for (let i = 0; i < info.width * info.height; i++) {
    if (data[i * 4 + 3] < 128) continue;
    const key = [0, 1, 2].map((c) => data[i * 4 + c] >> 3).join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const picked: number[][] = [];
  for (const [key] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    const rgb = key.split(",").map((v) => Number(v) * 8 + 4);
    if (picked.some((p) => Math.hypot(p[0] - rgb[0], p[1] - rgb[1], p[2] - rgb[2]) < 48)) continue;
    picked.push(rgb);
    if (picked.length === 6) break;
  }
  return picked.map((rgb) => `#${rgb.map((v) => Math.min(255, v).toString(16).padStart(2, "0")).join("")}`.toUpperCase());
}

/** The brand kit as the card and the board show it (GET /api/brands/[id]). */
export async function getBrandKit(id: string, db?: Db): Promise<BrandKit> {
  const brand = await brandsRepo(db).getById(id);
  const [assets, productCount] = await Promise.all([assetsRepo(db).listByBrand(id), productsRepo(db).countByBrand(id)]);
  const storage = storageClient(db);
  const logos: AssetView[] = await Promise.all(
    assets
      .filter((a) => a.kind === "logo")
      .map(async (a) => ({ id: a.id, kind: "logo" as const, url: await storage.signedUrl(a.storage_path), fileName: fileName(a) })),
  );
  const fontFiles: AssetView[] = assets
    .filter((a) => a.kind === "font")
    .map((a) => ({ id: a.id, kind: "font" as const, url: null, fileName: fileName(a) }));
  return {
    id: brand.id,
    storeUrl: brand.store_url,
    name: brand.name,
    researchStatus: brand.research_status as BrandKit["researchStatus"],
    logoAssetId: brand.logo_asset_id,
    colors: readColors(brand.colors),
    fonts: readFonts(brand.fonts),
    voice: brand.voice,
    valueProp: brand.value_prop,
    audience: brand.audience,
    productCount,
    logos,
    fontFiles,
  };
}

/** Checks that asset ids named in the brand kit belong to this brand and are the right kind. */
async function checkAssets(brandId: string, values: BrandKitPatch, db?: Db): Promise<void> {
  const wanted: Array<[string, AssetRow["kind"]]> = [];
  if (values.logoAssetId) wanted.push([values.logoAssetId, "logo"]);
  if (values.fonts?.headingAssetId) wanted.push([values.fonts.headingAssetId, "font"]);
  for (const [assetId, kind] of wanted) {
    let asset: AssetRow;
    try {
      asset = await assetsRepo(db).getById(assetId);
    } catch (error) {
      if (error instanceof NotFoundError) throw new ValidationError(`That ${kind} file wasn't found`);
      throw error;
    }
    if (asset.brand_id !== brandId) throw new ValidationError(`That ${kind} file belongs to another brand`);
    if (asset.kind !== kind) throw new ValidationError(`That file isn't a ${kind}`);
  }
}

function toRow(values: BrandKitPatch) {
  return {
    ...(values.name !== undefined && { name: values.name }),
    ...(values.logoAssetId !== undefined && { logo_asset_id: values.logoAssetId }),
    ...(values.colors !== undefined && { colors: values.colors }),
    ...(values.fonts !== undefined && { fonts: values.fonts }),
    ...(values.voice !== undefined && { voice: values.voice }),
    ...(values.valueProp !== undefined && { value_prop: values.valueProp }),
    ...(values.audience !== undefined && { audience: values.audience }),
  };
}

/**
 * "Looks right" on the brand kit card: saves the user's edits and marks the brand ready. Until a
 * brand is ready, the generation service refuses to run (Product & UX Design, step 3).
 */
export async function saveBrandKit(brandId: string, values: BrandKitValues, db?: Db): Promise<BrandKit> {
  const brand = await brandsRepo(db).getById(brandId);
  if (brand.research_status === "researching") throw new ValidationError("Research is still running; wait for it to finish");
  await checkAssets(brandId, values, db);
  await brandsRepo(db).update(brandId, { ...toRow(values), research_status: "ready" });
  return getBrandKit(brandId, db);
}

/** The agent changes the brand kit from chat ("make the voice more playful"); the status is unchanged. */
export async function updateBrandKit(brandId: string, patch: BrandKitPatch, db?: Db): Promise<BrandKit> {
  const brand = await brandsRepo(db).getById(brandId);
  // Fonts from chat are merged into the stored ones: "use Futura for headlines" must not blank the
  // text font or drop an uploaded headline font.
  if (patch.fonts) {
    const stored = readFonts(brand.fonts);
    patch = { ...patch, fonts: { ...stored, ...Object.fromEntries(Object.entries(patch.fonts).filter(([, v]) => v !== undefined)) } };
  }
  const row = toRow(patch);
  if (Object.keys(row).length === 0) throw new ValidationError("Nothing to change");
  await checkAssets(brandId, patch, db);
  await brandsRepo(db).update(brandId, row);
  return getBrandKit(brandId, db);
}

export type UploadFile = { name: string; type: string; bytes: Buffer };

function isFontFile(file: UploadFile): boolean {
  const lower = file.name.toLowerCase();
  return FONT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * uploadAsset (Technical Design section 4): a logo, font or guide image into the private assets
 * bucket plus an assets row. Logos are stored as PNG, like research's logos, so rendering only ever
 * reads PNG.
 */
export async function uploadAsset(brandId: string, kind: UploadKind, file: UploadFile, db?: Db): Promise<AssetView> {
  if (file.bytes.length === 0) throw new ValidationError("That file is empty");
  if (file.bytes.length > LIMITS.uploadBytes) throw new ValidationError("Files can be at most 4 MB");
  const typeOk = kind === "font" ? isFontFile(file) : UPLOAD_TYPES[kind].includes(file.type);
  if (!typeOk) {
    throw new ValidationError(kind === "font" ? "Fonts must be WOFF, WOFF2, TTF or OTF" : "Images must be PNG, JPG, WebP or SVG");
  }
  await brandsRepo(db).getById(brandId);

  let bytes = file.bytes;
  let mimeType = file.type || "application/octet-stream";
  let extension = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  if (kind === "logo" || kind === "guide_image") {
    try {
      const isSvg = file.type === "image/svg+xml";
      bytes = await sharp(file.bytes, { density: isSvg ? 300 : undefined })
        .resize(kind === "logo" ? 1200 : 2048, kind === "logo" ? 600 : 2048, { fit: "inside", withoutEnlargement: !isSvg })
        .png()
        .toBuffer();
    } catch {
      throw new ValidationError("That image couldn't be read");
    }
    mimeType = "image/png";
    extension = ".png";
  }
  const path = `${brandId}/${kind}-${randomUUID()}${extension}`;
  await storageClient(db).upload("assets", path, bytes, mimeType);
  const asset = await assetsRepo(db).insert({ brand_id: brandId, kind, storage_path: path, mime_type: mimeType, file_name: file.name.slice(0, 200) });
  const url = kind === "font" ? null : await storageClient(db).signedUrl(path);
  return { id: asset.id, kind, url, fileName: file.name };
}

/** GET /api/cron/keepalive: one cheap query a day so the free Supabase project doesn't pause. */
export async function keepAlive(db?: Db): Promise<{ brands: number }> {
  return { brands: (await brandsRepo(db).list()).length };
}
