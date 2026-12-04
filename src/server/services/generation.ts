import "server-only";
import sharp from "sharp";
import { z } from "zod";
import { AppError, ExternalServiceError, NotFoundError, PreconditionError, RateLimitError, ValidationError } from "@/lib/errors";
import { AdCopy, AdCopyDraft, headlineFits, MAX_HEADLINE_CHARS, MAX_HEADLINE_WORDS, readScene, VariantTextInput, type VariantDataPart, type VariantStatus, type VariantView } from "@/lib/ads";
import { readColors, readFonts } from "@/lib/brand-kit";
import type { GuideStrength } from "@/lib/campaign";
import { generationLimitMessage, LIMITS } from "../limits";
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
import { copyPrompt, copySystemPrompt, feedbackPrompt, scenePrompt } from "../generation/prompts";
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
  /** Overrides the app-wide limits (tests). */
  limits?: { perHour: number; perDay: number };
  now?: () => Date;
  writeCopy: (args: { system: string; prompt: string }) => Promise<AdCopy>;
  generateImage: typeof generateSceneImage;
  fetchPhoto: (url: string) => Promise<Buffer>;
  loadFonts: typeof loadBrandFonts;
  onVariant?: (part: VariantDataPart["data"]) => void;
};

/**
 * Shortens headlines over 6 words or 48 characters (up to 2 tries) instead of failing the whole batch. The 5-store
 * run showed the model writing 7–8 words for about half of Death Wish Coffee's batches.
 */
export async function enforceHeadlineLength(
  draft: AdCopyDraft,
  shorten: (headlines: string[]) => Promise<string[]>,
): Promise<AdCopy> {
  const ads = draft.ads.map((a) => ({ ...a }));
  for (let attempt = 0; attempt < 2; attempt++) {
    const long = ads.map((a, i) => ({ i, headline: a.headline })).filter((a) => !headlineFits(a.headline));
    if (long.length === 0) break;
    const shorter = await shorten(long.map((a) => a.headline));
    long.forEach((a, k) => {
      if (shorter[k]) ads[a.i].headline = shorter[k].trim();
    });
  }
  const checked = AdCopy.safeParse({ ads });
  if (!checked.success) {
    throw new ExternalServiceError(
      "gateway",
      "copy_invalid",
      `The model kept writing headlines over ${MAX_HEADLINE_WORDS} words or ${MAX_HEADLINE_CHARS} characters; try again`,
      true,
    );
  }
  return checked.data;
}

export const defaultGenerationDeps: GenerationDeps = {
  writeCopy: async ({ system, prompt }) =>
    enforceHeadlineLength(await generateStructured({ schema: AdCopyDraft, system, prompt }), async (headlines) => {
      const { headlines: shorter } = await generateStructured({
        schema: z.object({ headlines: z.array(z.string()).length(headlines.length) }),
        system: `Shorten each ad headline to at most ${MAX_HEADLINE_WORDS} words and ${MAX_HEADLINE_CHARS} characters. Keep its meaning, its brand voice and any product name. No hashtags, emoji or quotation marks.`,
        prompt: headlines.map((h, i) => `${i + 1}. ${h}`).join("\n"),
      });
      return shorter;
    }),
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
  // Each field on its own, so one odd value doesn't drop both fonts (PR B review 2 #4).
  const fonts = readFonts(brand.fonts);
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
  const report = (row: VariantRow) => {
    try {
      deps.onVariant?.({ ...toVariantView(row, ctx.campaign.id, storage.publicUrl), productTitle: product.title, angle: ad.angle, position: ad.position });
    } catch (error) {
      console.error("[generation] onVariant failed", row.id, error);
    }
  };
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
    const failed = { status: "failed", error: message.slice(0, 300) };
    // Never throw from here: one ad's failure mustn't reject the whole run. If saving "failed"
    // fails too, the stream and the run's result still say failed, and the row stays "generating"
    // until the 5-minute stuck rule shows it as failed.
    done = await variantsRepo(deps.db)
      .update(variant.id, failed)
      .catch((updateError) => {
        console.error("[generation] marking variant failed didn't save", variant.id, updateError);
        return { ...variant, ...failed };
      });
  }
  report(done);
  return done;
}

/**
 * One run per campaign (generateAds) or ad (regenerate, retry) at a time, across server processes:
 * the claim is a conditional update of generating_since on the row, which only one request can win
 * (gap PR F; replaces a per-process lock). A claim older than STUCK_AFTER_MS counts as abandoned.
 */
async function claimed<T>(
  claim: () => Promise<string | null>,
  release: (token: string) => Promise<void>,
  busyMessage: string,
  run: () => Promise<T>,
): Promise<T> {
  const token = await claim();
  if (!token) throw new PreconditionError(busyMessage);
  try {
    return await run();
  } finally {
    await release(token).catch((error) => console.error("[generation] releasing the claim failed", error));
  }
}

/** Refuses before any model call when the app-wide limit is reached (RateLimitError → "Demo limit reached"). */
async function checkLimit(deps: GenerationDeps, adding: number): Promise<void> {
  const now = (deps.now ?? (() => new Date()))().getTime();
  const variants = variantsRepo(deps.db);
  const [lastHour, lastDay] = await Promise.all([
    variants.countCreatedSince(new Date(now - 60 * 60 * 1000)),
    variants.countCreatedSince(new Date(now - 24 * 60 * 60 * 1000)),
  ]);
  const message = generationLimitMessage({ lastHour, lastDay, adding }, deps.limits);
  if (message) throw new RateLimitError(message);
}

async function loadGuide(campaign: CampaignRow, db?: Db) {
  if (!campaign.guide_asset_id) return null;
  const asset = await assetsRepo(db).getById(campaign.guide_asset_id);
  const image = await storageClient(db).download("assets", asset.storage_path);
  return { image, strength: (campaign.guide_strength ?? "balanced") as GuideStrength };
}

export type GenerateAdsResult = { campaignId: string; ads: number; drafts: number; failed: number; failures: string[] };

/** generateAds (agent tool): 4 ads for a confirmed campaign. */
export async function generateAds(brandId: string, campaignId: string, deps: GenerationDeps = defaultGenerationDeps): Promise<GenerateAdsResult> {
  const repo = campaignsRepo(deps.db);
  // The services' guard order (test 22): brand kit first, then the campaign; an unknown campaign
  // is reported as such, not as busy (a claim on a missing row also fails).
  const brand = await brandsRepo(deps.db).getById(brandId);
  if (brand.research_status !== "ready") throw new PreconditionError("Confirm the brand kit before generating ads");
  await repo.getById(campaignId).catch((error) => {
    if (error instanceof NotFoundError) throw new PreconditionError("Set up a campaign with confirmCampaign first");
    throw error;
  });
  return claimed(
    () => repo.claim(campaignId, STUCK_AFTER_MS),
    (token) => repo.release(campaignId, token),
    "Already generating these ads",
    () => runGenerateAds(brandId, campaignId, deps),
  );
}

async function runGenerateAds(brandId: string, campaignId: string, deps: GenerationDeps): Promise<GenerateAdsResult> {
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

  const existingAds = await adsRepo(deps.db).listByCampaign(campaign.id);
  const existingVariants = await variantsRepo(deps.db).listByAds(existingAds.map((a) => a.id));
  if (existingVariants.some((v) => v.status === "generating" && Date.now() - new Date(v.created_at).getTime() < STUCK_AFTER_MS)) {
    throw new PreconditionError("Already generating these ads");
  }

  const products = await productsRepo(deps.db).getByIds(await campaignsRepo(deps.db).productIds(campaign.id));
  if (products.length === 0) throw new PreconditionError("This campaign has no products");
  await checkLimit(deps, LIMITS.adsPerGeneration);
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
      today: (deps.now ?? (() => new Date()))(),
    }),
  });
  // The model must only use the campaign's products; anything else falls back to them in order.
  const byId = new Map(products.map((p) => [p.id, p]));
  const plan = copy.ads.slice(0, LIMITS.adsPerGeneration).map((a, i) => ({ ...a, scene: readScene(a.scene), product: byId.get(a.productId) ?? products[i % products.length] }));

  // Positions continue after the campaign's earlier ads, so "Ad 5" follows "Ad 4".
  const lastPosition = Math.max(0, ...existingAds.map((a) => a.position));
  const prompts = plan.map((a) => scenePrompt({ productTitle: a.product.title, angle: a.angle, guide: guide?.strength ?? null, scene: a.scene }));
  const rows = await adsRepo(deps.db).insertWithVariants(
    plan.map((a, i) => ({
      ad: { campaign_id: campaign.id, product_id: a.product.id, angle: a.angle, headline: a.headline, cta: a.cta, position: lastPosition + i + 1, scene: a.scene },
      variant: { version: 1, headline: a.headline, cta: a.cta, text_mode: "code", prompt: prompts[i], model: IMAGE_MODEL, status: "generating" },
    })),
  );
  const ads = rows.map((r) => r.ad);
  const ctx: RunContext = { brand, campaign, kit, guide, deps };
  const storage = storageClient(deps.db);

  const results = await Promise.all(
    rows.map(async ({ ad, variant }, i) => {
      const product = plan[i].product;
      try {
        deps.onVariant?.({ ...toVariantView(variant, campaign.id, storage.publicUrl), productTitle: product.title, angle: ad.angle, position: ad.position });
      } catch (error) {
        console.error("[generation] onVariant failed", variant.id, error);
      }
      return produceVariant(ctx, ad, product, variant, prompts[i]);
    }),
  );
  // Anything that didn't end as a draft (failed, or a row whose failure couldn't be saved) counts as failed.
  const failed = results.filter((r) => r.status !== "draft");
  return {
    campaignId: campaign.id,
    ads: ads.length,
    drafts: results.length - failed.length,
    failed: failed.length,
    failures: failed.map((r) => r.error ?? "Didn't finish"),
  };
}

async function loadForVariant(brandId: string, variantId: string, db?: Db) {
  const variant = await variantsRepo(db).getById(variantId);
  const ad = await adsRepo(db).getById(variant.ad_id);
  const campaign = await campaignsRepo(db).getById(ad.campaign_id);
  if (campaign.brand_id !== brandId) throw new NotFoundError(`Variant ${variantId} not found`);
  const brand = await brandsRepo(db).getById(brandId);
  return { variant, ad, campaign, brand };
}

/** The feedback that led to this variant, oldest first (v2's, then v3's…), walking parent links. */
function feedbackChain(variant: VariantRow, siblings: VariantRow[]): string[] {
  const byId = new Map(siblings.map((v) => [v.id, v]));
  const chain: string[] = [];
  for (let v: VariantRow | undefined = variant; v; v = v.parent_variant_id ? byId.get(v.parent_variant_id) : undefined) {
    if (v.feedback) chain.unshift(v.feedback);
    if (chain.length > 20) break;
  }
  return chain;
}

export type RegenerateOptions = { feedback?: string | null; guideAssetId?: string | null; guideStrength?: GuideStrength | null };

/**
 * regenerateVariant (agent tool): a new variant of the same ad from the previous one's
 * prompt plus the feedback, linked by parent_variant_id, with the feedback stored on it (test 19).
 */
export async function regenerateVariant(
  brandId: string,
  variantId: string,
  options: RegenerateOptions = {},
  deps: GenerationDeps = defaultGenerationDeps,
): Promise<{ variantId: string; version: number; status: string; error: string | null }> {
  const { ad } = await loadForVariant(brandId, variantId, deps.db);
  const repo = adsRepo(deps.db);
  return claimed(
    () => repo.claim(ad.id, STUCK_AFTER_MS),
    (token) => repo.release(ad.id, token),
    "This ad is already generating",
    () => runRegenerate(brandId, variantId, options, deps),
  );
}

/**
 * Retry on a failed tile (Kai, 12-02): runs the failed variant again in place, with its stored
 * prompt, headline and CTA (a failed variant has no image to keep), without the agent. Only the
 * ad's newest variant, and only if it failed (or is stuck past STUCK_AFTER_MS), can be retried.
 * Called through retryVariants, which checks the generation limit for the batch.
 */
export async function retryVariant(brandId: string, variantId: string, deps: GenerationDeps = defaultGenerationDeps): Promise<VariantView> {
  const { ad, campaign, brand } = await loadForVariant(brandId, variantId, deps.db);
  if (brand.research_status !== "ready") throw new PreconditionError("Confirm the brand kit before generating ads");
  const [product] = await productsRepo(deps.db).getByIds([ad.product_id]);
  if (!product) throw new PreconditionError("This ad's product is no longer in the catalog");
  const storage = storageClient(deps.db);
  const repo = adsRepo(deps.db);
  return claimed(
    () => repo.claim(ad.id, STUCK_AFTER_MS),
    (token) => repo.release(ad.id, token),
    "This ad is already generating",
    async () => {
      // Checked inside the claim: another Retry may have finished this variant meanwhile.
      const siblings = await variantsRepo(deps.db).listByAds([ad.id]);
      const variant = siblings.find((v) => v.id === variantId);
      if (!variant) throw new NotFoundError(`Variant ${variantId} not found`);
      if (siblings.at(-1)?.id !== variantId) throw new PreconditionError("Only the ad's newest version can be retried");
      if (toVariantView(variant, campaign.id, storage.publicUrl).status !== "failed") {
        throw new PreconditionError("Only an ad that didn't finish can be retried");
      }
      const kit = await loadRenderKit(brand, deps);
      const guide = await loadGuide(campaign, deps.db);
      const prompt = variant.prompt ?? scenePrompt({ productTitle: product.title, angle: ad.angle, guide: guide?.strength ?? null, scene: readScene(ad.scene) });
      // created_at restarts, so the stuck rule and the limits measure this attempt.
      const again = await variantsRepo(deps.db).update(variant.id, { status: "generating", error: null, created_at: new Date().toISOString() });
      const done = await produceVariant({ brand, campaign, kit, guide, deps }, ad, product, again, prompt);
      return toVariantView(done, campaign.id, storage.publicUrl);
    },
  );
}

/** "Retry failed (n)": the retries run in parallel here, since the browser sends server actions one at a time. */
export async function retryVariants(brandId: string, variantIds: string[], deps: GenerationDeps = defaultGenerationDeps): Promise<{ retried: number; errors: string[] }> {
  // One limit check for the whole batch: parallel checks would each see the same count.
  await checkLimit(deps, variantIds.length);
  const results = await Promise.allSettled(variantIds.map((id) => retryVariant(brandId, id, deps)));
  const errors = results.flatMap((r) => {
    if (r.status === "fulfilled") return [];
    // Only our own errors carry a message meant for users; anything else is logged.
    if (r.reason instanceof AppError) return [r.reason.message];
    console.error("[retryVariants]", r.reason);
    return ["Something went wrong on our side. Try again."];
  });
  return { retried: results.length - errors.length, errors };
}

async function runRegenerate(
  brandId: string,
  variantId: string,
  options: RegenerateOptions,
  deps: GenerationDeps,
): Promise<{ variantId: string; version: number; status: string; error: string | null }> {
  const { variant, ad, campaign, brand } = await loadForVariant(brandId, variantId, deps.db);
  const [product] = await productsRepo(deps.db).getByIds([ad.product_id]);
  if (!product) throw new PreconditionError("This ad's product is no longer in the catalog");
  if (brand.research_status !== "ready") throw new PreconditionError("Confirm the brand kit before generating ads");
  const feedback = options.feedback?.trim() || null;
  if (feedback && feedback.length > LIMITS.feedbackChars) throw new ValidationError(`Feedback can be at most ${LIMITS.feedbackChars} characters`);
  const siblings = await variantsRepo(deps.db).listByAds([ad.id]);
  if (siblings.some((v) => v.status === "generating" && Date.now() - new Date(v.created_at).getTime() < STUCK_AFTER_MS)) {
    throw new PreconditionError("This ad is already generating");
  }
  await checkLimit(deps, 1);

  let guide: RunContext["guide"] = null;
  if (options.guideAssetId) {
    const asset = await assetsRepo(deps.db).getById(options.guideAssetId);
    if (asset.brand_id !== brandId) throw new ValidationError("That guide image belongs to another brand");
    if (asset.kind !== "guide_image") throw new ValidationError("That file isn't a guide image");
    guide = { image: await storageClient(deps.db).download("assets", asset.storage_path), strength: options.guideStrength ?? "balanced" };
  } else {
    guide = await loadGuide(campaign, deps.db);
  }
  // Rebuilt every time from the template, the guide actually sent now, and the feedback history,
  // so an old guide line never refers to an image 2 that isn't sent (review finding).
  const history = [...feedbackChain(variant, siblings), ...(feedback ? [feedback] : [])];
  const prompt = history.reduce(
    (text, note) => feedbackPrompt(text, note),
    // The ad's recipe is kept, so v2 is the same kind of scene as v1 (ad quality Q2).
    scenePrompt({ productTitle: product.title, angle: ad.angle, guide: guide?.strength ?? null, scene: readScene(ad.scene) }),
  );
  // Loaded before the row exists, so a failure here can't leave it stuck on "generating".
  const kit = await loadRenderKit(brand, deps);

  const insertNext = async () =>
    variantsRepo(deps.db).insert({
      ad_id: ad.id,
      parent_variant_id: variant.id,
      version: (await variantsRepo(deps.db).latestVersion(ad.id)) + 1,
      headline: variant.headline,
      cta: variant.cta,
      text_mode: variant.text_mode,
      prompt,
      model: IMAGE_MODEL,
      feedback,
      status: "generating",
    });
  // Two regenerates from different server processes can pick the same version; retry once.
  const next = await insertNext().catch((error: { code?: string }) => {
    if (error?.code === "23505") return insertNext();
    throw error;
  });
  const storage = storageClient(deps.db);
  try {
    deps.onVariant?.({ ...toVariantView(next, campaign.id, storage.publicUrl), productTitle: product.title, angle: ad.angle, position: ad.position });
  } catch (error) {
    console.error("[generation] onVariant failed", next.id, error);
  }
  const done = await produceVariant({ brand, campaign, kit, guide, deps }, ad, product, next, prompt);
  return { variantId: done.id, version: done.version, status: done.status, error: done.error };
}

/**
 * editVariantText (drawer): new headline/CTA drawn over the stored scene. No image model call, so it
 * takes about a second (test 20).
 */
export async function editVariantText(
  brandId: string,
  variantId: string,
  text: { headline: string; cta: string },
  deps: Pick<GenerationDeps, "db" | "loadFonts"> = defaultGenerationDeps,
): Promise<VariantView> {
  const { variant, campaign, brand } = await loadForVariant(brandId, variantId, deps.db);
  if (!variant.scene_path) throw new PreconditionError("This variant has no finished image to edit yet");
  if (variant.text_mode !== "code") throw new PreconditionError("This variant's text is part of the image; regenerate it instead");
  const storage = storageClient(deps.db);
  const scene = await storage.download("ads", variant.scene_path);
  const kit = await loadRenderKit(brand, deps);
  const png = await renderVariant(scene, { ...kit, headline: text.headline, cta: text.cta, offer: campaign.offer });
  // A new file name, so browsers and the CDN don't show the old image.
  const imagePath = await storage.upload("ads", variant.scene_path.replace(/-scene\.png$/, `-t${Date.now()}.png`), png, "image/png");
  const updated = await variantsRepo(deps.db).update(variant.id, { headline: text.headline, cta: text.cta, image_path: imagePath });
  // The replaced render is no longer referenced; don't let edits pile up files in the bucket.
  if (variant.image_path && variant.image_path !== variant.scene_path && variant.image_path !== imagePath) {
    await storage.remove("ads", [variant.image_path]).catch(() => undefined);
  }
  return toVariantView(updated, campaign.id, storage.publicUrl);
}

// The agent's tools by board position (Technical Design section 3; Kai, 12-02): "ad 2" is the tile
// the user sees (ads.position), so the model never handles ad or variant ids.

export type AdAtPosition = { ad: AdRow; newest: VariantRow | undefined; productTitle: string };

/** A campaign's ads in board order, each with its newest variant (the one its tile shows). */
export async function adsByPosition(brandId: string, campaignId: string, db?: Db): Promise<AdAtPosition[]> {
  const campaign = await campaignsRepo(db).getById(campaignId);
  if (campaign.brand_id !== brandId) throw new PreconditionError("That campaign belongs to another brand");
  const ads = await adsRepo(db).listByCampaign(campaignId);
  const variants = await variantsRepo(db).listByAds(ads.map((a) => a.id));
  const titles = new Map((await productsRepo(db).getByIds([...new Set(ads.map((a) => a.product_id))])).map((p) => [p.id, p.title]));
  return ads.map((ad) => ({
    ad,
    newest: variants.filter((v) => v.ad_id === ad.id).sort((x, y) => x.version - y.version).at(-1),
    productTitle: titles.get(ad.product_id) ?? "(no longer in the catalog)",
  }));
}

/** The ads at these positions ("all" = every ad); an unknown position is refused, naming the real ones. */
export async function pickPositions(brandId: string, campaignId: string, positions: "all" | number[], db?: Db): Promise<AdAtPosition[]> {
  const all = await adsByPosition(brandId, campaignId, db);
  if (all.length === 0) throw new PreconditionError("This campaign has no ads yet");
  if (positions === "all") return all;
  const wanted = [...new Set(positions)];
  const missing = wanted.filter((p) => !all.some((a) => a.ad.position === p));
  if (missing.length) {
    throw new ValidationError(`No ad ${missing.join(", ")} on the board; it has ads ${all.map((a) => a.ad.position).join(", ")}`);
  }
  return all.filter((a) => wanted.includes(a.ad.position));
}

/** listAds (agent tool): what each tile shows, by position. */
export async function listAds(brandId: string, campaignId: string, db?: Db) {
  const publicUrl = storageClient(db).publicUrl;
  return (await adsByPosition(brandId, campaignId, db)).map(({ ad, newest, productTitle }) => {
    const view = newest ? toVariantView(newest, campaignId, publicUrl) : null;
    return {
      position: ad.position,
      product: productTitle,
      angle: ad.angle,
      headline: view?.headline ?? ad.headline,
      cta: view?.cta ?? ad.cta,
      status: view?.status ?? "generating",
      version: view?.version ?? 1,
    };
  });
}

export type PositionResult = { position: number; ok: boolean; version?: number; status?: string; error?: string };

function failedAt(position: number, reason: unknown): PositionResult {
  if (reason instanceof AppError) return { position, ok: false, error: reason.message };
  console.error("[generation] by position", position, reason);
  return { position, ok: false, error: "Something went wrong on our side." };
}

/**
 * regenerateAds (agent tool): a new version of each picked ad from its newest one, in parallel, with
 * the feedback (and an optional guide image). One limit check for the batch, like retryVariants.
 */
export async function regenerateAds(
  brandId: string,
  campaignId: string,
  positions: "all" | number[],
  options: RegenerateOptions = {},
  deps: GenerationDeps = defaultGenerationDeps,
): Promise<{ results: PositionResult[] }> {
  const picked = await pickPositions(brandId, campaignId, positions, deps.db);
  await checkLimit(deps, picked.length);
  const settled = await Promise.allSettled(
    picked.map(async ({ newest }) => {
      if (!newest) throw new PreconditionError("This ad has no version yet");
      return regenerateVariant(brandId, newest.id, options, deps);
    }),
  );
  return {
    results: settled.map((r, i) =>
      r.status === "fulfilled"
        ? { position: picked[i].ad.position, ok: r.value.status !== "failed", version: r.value.version, status: r.value.status, error: r.value.error ?? undefined }
        : failedAt(picked[i].ad.position, r.reason),
    ),
  };
}

/** editAds (agent tool): new headline and/or CTA on each ad's newest version, redrawn over its scene (no new image). */
export async function editAds(
  brandId: string,
  campaignId: string,
  edits: { position: number; headline?: string; cta?: string }[],
  deps: Pick<GenerationDeps, "db" | "loadFonts" | "onVariant"> = defaultGenerationDeps,
): Promise<{ results: PositionResult[] }> {
  // Two edits of one ad (headline in one, CTA in the other) are one change; run separately, the
  // second would write back the headline the first replaced (PR J review #3).
  const merged = [...new Map(edits.map((e) => [e.position, { position: e.position } as (typeof edits)[number]])).values()];
  for (const e of edits) Object.assign(merged.find((m) => m.position === e.position)!, Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)));
  const picked = await pickPositions(brandId, campaignId, merged.map((e) => e.position), deps.db);
  const results: PositionResult[] = [];
  for (const edit of merged) {
    const at = picked.find((p) => p.ad.position === edit.position)!;
    try {
      if (!at.newest) throw new PreconditionError("This ad has no version yet");
      const text = VariantTextInput.safeParse({ headline: edit.headline ?? at.newest.headline, cta: edit.cta ?? at.newest.cta });
      if (!text.success) throw new ValidationError(text.error.issues[0].message);
      const view = await editVariantText(brandId, at.newest.id, text.data, deps);
      deps.onVariant?.({ ...view, productTitle: at.productTitle, angle: at.ad.angle, position: at.ad.position });
      results.push({ position: edit.position, ok: true, version: view.version, status: view.status });
    } catch (error) {
      results.push(failedAt(edit.position, error));
    }
  }
  return { results };
}
