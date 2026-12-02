import "server-only";
import sharp from "sharp";
import { ExternalServiceError, NotFoundError, PreconditionError, ValidationError } from "@/lib/errors";
import { AdCopy, type VariantDataPart, type VariantStatus, type VariantView } from "@/lib/ads";
import { BrandFonts, readColors } from "@/lib/brand-kit";
import type { GuideStrength } from "@/lib/campaign";
import { LIMITS } from "../limits";
import { brandsRepo, type BrandRow } from "../repositories/brands";
import { campaignsRepo, type CampaignRow } from "../repositories/campaigns";
import { productsRepo, type ProductRow } from "../repositories/products";
import { assetsRepo } from "../repositories/assets";
import { adsRepo, type AdRow } from "../repositories/ads";
import { variantsRepo, type VariantRow } from "../repositories/variants";
import { storageClient } from "../clients/storage";
import { fetchBytes } from "../clients/http";
import { generateSceneImage, generateStructured, IMAGE_MODEL } from "../clients/gateway";
import { isOnSale } from "../clients/shopify";
import { copyPrompt, copySystemPrompt, scenePrompt } from "../generation/prompts";
import { loadBrandFonts } from "../render/fonts";
import { renderVariant, type RenderInput } from "../render/render";
import type { Db } from "../db";

// Generation service (Technical Design section 1.4): ads, ad_variants, images, rendering.
// generateAds writes 4 ads' copy in one structured call, then per ad in parallel:
// variant row (generating) → product photo → image model → scene → render → upload → draft.
// Every change to a variant is reported through onVariant, which the chat route turns into a
// data-variant stream part so the board's tiles fill in one by one.

export type GenerationDeps = {
  db?: Db;
  writeCopy: (args: { system: string; prompt: string }) => Promise<AdCopy>;
  generateImage: typeof generateSceneImage;
  fetchPhoto: (url: string) => Promise<Buffer>;
  loadFonts: typeof loadBrandFonts;
  onVariant?: (part: VariantDataPart["data"]) => void;
};

export const defaultGenerationDeps: GenerationDeps = {
  writeCopy: ({ system, prompt }) => generateStructured({ schema: AdCopy, system, prompt }),
  generateImage: generateSceneImage,
  fetchPhoto: async (url) => (await fetchBytes(url, 15 * 1024 * 1024)).bytes,
  loadFonts: loadBrandFonts,
};

/** A stuck row (still generating after 5 minutes) is reported as failed; nothing is written (R5 #14). */
export const STUCK_AFTER_MS = 5 * 60 * 1000;

export function toVariantView(row: VariantRow, campaignId: string, publicUrl: (path: string) => string, now = Date.now()): VariantView {
  const stuck = row.status === "generating" && now - new Date(row.created_at).getTime() > STUCK_AFTER_MS;
  return {
    id: row.id,
    adId: row.ad_id,
    campaignId,
    version: row.version,
    parentVariantId: row.parent_variant_id,
    status: (stuck ? "failed" : row.status) as VariantStatus,
    headline: row.headline,
    cta: row.cta,
    textMode: row.text_mode as "code" | "model",
    feedback: row.feedback,
    error: stuck ? "Didn't finish" : row.error,
    imageUrl: row.image_path ? publicUrl(row.image_path) : null,
    createdAt: row.created_at,
  };
}

export type RenderKit = Omit<RenderInput, "headline" | "cta" | "offer">;

/** Logo, colors and fonts for rendering one brand's ads. */
export async function loadRenderKit(brand: BrandRow, deps: Pick<GenerationDeps, "db" | "loadFonts">): Promise<RenderKit> {
  const storage = storageClient(deps.db);
  const assets = assetsRepo(deps.db);
  const fonts = BrandFonts.safeParse(brand.fonts).success ? BrandFonts.parse(brand.fonts) : { heading: null, body: null };
  const logoPng = brand.logo_asset_id
    ? await assets
        .getById(brand.logo_asset_id)
        .then((a) => storage.download("assets", a.storage_path))
        .catch(() => null)
    : null;
  const uploaded = fonts.headingAssetId
    ? await assets
        .getById(fonts.headingAssetId)
        .then((a) => storage.download("assets", a.storage_path))
        .catch(() => null)
    : null;
  return { colors: readColors(brand.colors), logoPng, fonts: await deps.loadFonts(fonts, uploaded) };
}

/** The product photo (position 1), resized to at most 1024 px, as PNG for the image model. */
async function productPhoto(product: ProductRow, deps: GenerationDeps): Promise<Buffer> {
  const url = (Array.isArray(product.image_urls) ? (product.image_urls as string[]) : [])[0];
  if (!url) throw new ValidationError(`${product.title} has no photo`);
  const raw = await deps.fetchPhoto(url);
  return sharp(raw).resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

type RunContext = {
  brand: BrandRow;
  campaign: CampaignRow;
  kit: RenderKit;
  guide: { image: Buffer; strength: GuideStrength } | null;
  deps: GenerationDeps;
};

/**
 * Image → scene → render → upload for one variant row that is already `generating`. Ends `draft`
 * with image_path, or `failed` with error; never throws (one failed image leaves the other 3 alone).
 */
export async function produceVariant(
  ctx: RunContext,
  ad: AdRow,
  product: ProductRow,
  variant: VariantRow,
  prompt: string,
): Promise<VariantRow> {
  const { deps } = ctx;
  const storage = storageClient(deps.db);
  // Reporting can't change what was stored: a throwing stream writer must not turn a saved draft
  // into a failed row.
  const report = (row: VariantRow) => safeReport(deps, row, ctx.campaign.id, product.title, ad.angle);
  let done: VariantRow;
  try {
    const photo = await productPhoto(product, deps);
    const image = await deps.generateImage({ images: [photo, ...(ctx.guide ? [ctx.guide.image] : [])], prompt });
    const base = `${ctx.brand.id}/${ad.id}/v${variant.version}-${variant.id.slice(0, 8)}`;
    const scene = await sharp(image.bytes).png().toBuffer();
    const scenePath = await storage.upload("ads", `${base}-scene.png`, scene, "image/png");
    const png = await renderVariant(scene, { ...ctx.kit, headline: variant.headline, cta: variant.cta, offer: ctx.campaign.offer });
    const imagePath = await storage.upload("ads", `${base}.png`, png, "image/png");
    done = await variantsRepo(deps.db).update(variant.id, { status: "draft", scene_path: scenePath, image_path: imagePath, model: image.model, error: null });
  } catch (error) {
    console.error("[generation] variant failed", variant.id, error);
    const message = error instanceof ExternalServiceError || error instanceof ValidationError ? error.message : "Didn't finish";
    done = await variantsRepo(deps.db).update(variant.id, { status: "failed", error: message.slice(0, 300) });
  }
  report(done);
  return done;
}

function safeReport(deps: GenerationDeps, row: VariantRow, campaignId: string, productTitle: string, angle: string) {
  try {
    deps.onVariant?.({ ...toVariantView(row, campaignId, storageClient(deps.db).publicUrl), productTitle, angle });
  } catch (error) {
    console.error("[generation] onVariant failed", row.id, error);
  }
}

/**
 * One run per campaign (generateAds) or ad (retry, regenerate) at a time, across server instances:
 * the claim is a conditional update of generating_since on the row, which only one request can win.
 * A claim older than STUCK_AFTER_MS counts as abandoned (a crashed request), so it can't block forever.
 */
async function claimed<T>(claim: () => Promise<boolean>, release: () => Promise<void>, busyMessage: string, run: () => Promise<T>): Promise<T> {
  if (!(await claim())) throw new PreconditionError(busyMessage);
  try {
    return await run();
  } finally {
    await release().catch((error) => console.error("[generation] release failed", error));
  }
}

/** Board positions (1-based, oldest ad first): how the user and the agent name ads ("ad 2"). */
export async function adPositions(campaignId: string, db?: Db): Promise<Map<string, number>> {
  const ads = await adsRepo(db).listByCampaign(campaignId);
  return new Map(ads.map((a, i) => [a.id, i + 1]));
}

async function loadGuide(campaign: CampaignRow, db?: Db) {
  if (!campaign.guide_asset_id) return null;
  const asset = await assetsRepo(db).getById(campaign.guide_asset_id);
  const image = await storageClient(db).download("assets", asset.storage_path);
  return { image, strength: (campaign.guide_strength ?? "balanced") as GuideStrength };
}

export type GenerateAdsResult = { campaignId: string; ads: number; positions: number[]; drafts: number; failed: number; failures: string[] };

/** generateAds (agent tool): 4 ads for a confirmed campaign. */
export async function generateAds(brandId: string, campaignId: string, deps: GenerationDeps = defaultGenerationDeps): Promise<GenerateAdsResult> {
  const brand = await brandsRepo(deps.db).getById(brandId);
  if (brand.research_status !== "ready") throw new PreconditionError("Confirm the brand kit before generating ads");
  let campaign: CampaignRow;
  try {
    campaign = await campaignsRepo(deps.db).getById(campaignId);
  } catch (error) {
    if (error instanceof NotFoundError) throw new PreconditionError("Set up a campaign with confirmCampaign first");
    throw error;
  }
  if (campaign.brand_id !== brandId) throw new PreconditionError("That campaign belongs to another brand");

  const products = await productsRepo(deps.db).getByIds(await campaignsRepo(deps.db).productIds(campaign.id));
  if (products.length === 0) throw new PreconditionError("This campaign has no products");

  const repo = campaignsRepo(deps.db);
  return claimed(
    () => repo.claimGeneration(campaign.id, STUCK_AFTER_MS),
    () => repo.releaseGeneration(campaign.id),
    "Already generating these ads",
    () => runGenerateAds(brand, campaign, products, deps),
  );
}

async function runGenerateAds(brand: BrandRow, campaign: CampaignRow, products: ProductRow[], deps: GenerationDeps): Promise<GenerateAdsResult> {
  // Everything that can fail is loaded before any row is written, so a failure can't leave ads
  // without variants (tiles stuck on "Generating…").
  const kit = await loadRenderKit(brand, deps);
  const guide = await loadGuide(campaign, deps.db);

  const copy = await deps.writeCopy({
    system: copySystemPrompt(),
    prompt: copyPrompt({
      brand: { name: brand.name, voice: brand.voice, valueProp: brand.value_prop, audience: brand.audience },
      campaign: { name: campaign.name, goal: campaign.goal, offer: campaign.offer, cta: campaign.cta },
      products: products.map((p) => ({ id: p.id, title: p.title, description: p.description, price: p.price, onSale: isOnSale(p.price, p.compare_at_price) })),
    }),
  });
  // The model must only use the campaign's products; anything else falls back to them in order.
  const byId = new Map(products.map((p) => [p.id, p]));
  const plan = copy.ads.slice(0, LIMITS.adsPerGeneration).map((a, i) => ({ ...a, product: byId.get(a.productId) ?? products[i % products.length] }));

  const ads = await adsRepo(deps.db).insertMany(
    plan.map((a) => ({ campaign_id: campaign.id, product_id: a.product.id, angle: a.angle, headline: a.headline, cta: a.cta })),
  );
  const ctx: RunContext = { brand, campaign, kit, guide, deps };

  const results = await Promise.all(
    ads.map(async (ad, i) => {
      const product = plan[i].product;
      const prompt = scenePrompt({ productTitle: product.title, angle: ad.angle, guide: guide?.strength ?? null });
      const variant = await variantsRepo(deps.db).insert({
        ad_id: ad.id,
        version: 1,
        headline: ad.headline,
        cta: ad.cta,
        text_mode: "code",
        prompt,
        model: IMAGE_MODEL,
        status: "generating",
      });
      safeReport(deps, variant, campaign.id, product.title, ad.angle);
      return produceVariant(ctx, ad, product, variant, prompt);
    }),
  );
  const failed = results.filter((r) => r.status === "failed");
  const positions = await adPositions(campaign.id, deps.db);
  return {
    campaignId: campaign.id,
    ads: ads.length,
    positions: ads.map((a) => positions.get(a.id) ?? 0),
    drafts: results.length - failed.length,
    failed: failed.length,
    failures: failed.map((r) => r.error ?? "Didn't finish"),
  };
}

/**
 * Retry on a failed tile (Kai, 12-02): runs the same variant again (same prompt, headline and CTA),
 * in place, because a failed variant has no image to keep. Only a failed variant can be retried.
 */
export async function retryVariant(brandId: string, variantId: string, deps: GenerationDeps = defaultGenerationDeps): Promise<VariantView> {
  const variant = await variantsRepo(deps.db).getById(variantId);
  const ad = await adsRepo(deps.db).getById(variant.ad_id);
  const campaign = await campaignsRepo(deps.db).getById(ad.campaign_id);
  if (campaign.brand_id !== brandId) throw new NotFoundError(`Variant ${variantId} not found`);
  const view = toVariantView(variant, campaign.id, storageClient(deps.db).publicUrl);
  if (view.status !== "failed") throw new PreconditionError("Only an ad that didn't finish can be retried");
  const [product] = await productsRepo(deps.db).getByIds([ad.product_id]);
  if (!product) throw new PreconditionError("This ad's product is no longer in the catalog");
  const brand = await brandsRepo(deps.db).getById(brandId);

  const repo = adsRepo(deps.db);
  return claimed(
    () => repo.claimGeneration(ad.id, STUCK_AFTER_MS),
    () => repo.releaseGeneration(ad.id),
    "This ad is already generating",
    async () => {
      const kit = await loadRenderKit(brand, deps);
      const guide = await loadGuide(campaign, deps.db);
      const prompt = variant.prompt ?? scenePrompt({ productTitle: product.title, angle: ad.angle, guide: guide?.strength ?? null });
      // created_at restarts so the stuck check measures this attempt, not the failed one.
      const again = await variantsRepo(deps.db).update(variant.id, { status: "generating", error: null, created_at: new Date().toISOString() });
      const done = await produceVariant({ brand, campaign, kit, guide, deps }, ad, product, again, prompt);
      return toVariantView(done, campaign.id, storageClient(deps.db).publicUrl);
    },
  );
}

export type AdSummary = { position: number; adId: string; product: string; angle: string; headline: string; cta: string; status: VariantStatus; version: number };

/** listAds (agent tool): the campaign's ads by board position, so "ad 2" means the same thing to both. */
export async function listAds(brandId: string, campaignId: string, db?: Db): Promise<AdSummary[]> {
  const campaign = await campaignsRepo(db).getById(campaignId);
  if (campaign.brand_id !== brandId) throw new PreconditionError("That campaign belongs to another brand");
  const ads = await adsRepo(db).listByCampaign(campaignId);
  const variants = await variantsRepo(db).listByAds(ads.map((a) => a.id));
  const products = new Map((await productsRepo(db).getByIds([...new Set(ads.map((a) => a.product_id))])).map((p) => [p.id, p.title]));
  const publicUrl = storageClient(db).publicUrl;
  return ads.map((ad, i) => {
    const latest = variants.filter((v) => v.ad_id === ad.id).sort((a, b) => a.version - b.version).at(-1);
    const view = latest ? toVariantView(latest, campaignId, publicUrl) : null;
    return {
      position: i + 1,
      adId: ad.id,
      product: products.get(ad.product_id) ?? "(no longer in the catalog)",
      angle: ad.angle,
      headline: view?.headline ?? ad.headline,
      cta: view?.cta ?? ad.cta,
      status: view?.status ?? "generating",
      version: view?.version ?? 1,
    };
  });
}
