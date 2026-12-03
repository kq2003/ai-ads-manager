import "server-only";
import JSZip from "jszip";
import type { AdView, BoardView, ReviewStatus, VariantDataPart } from "@/lib/ads";
import { AppError, PreconditionError } from "@/lib/errors";
import { adsRepo } from "../repositories/ads";
import { brandsRepo } from "../repositories/brands";
import { variantsRepo } from "../repositories/variants";
import { campaignsRepo } from "../repositories/campaigns";
import { productsRepo } from "../repositories/products";
import { storageClient } from "../clients/storage";
import { pickPositions, toVariantView, type PositionResult } from "./generation";
import type { Db } from "../db";

// Review service (Technical Design section 1.4): variant status and what leaves the app.
// getBoard is GET /api/brands/[id]/board?campaign=<id>: a campaign's ads and their variants.

export async function getBoard(brandId: string, campaignId: string, db?: Db, now = Date.now()): Promise<BoardView> {
  const campaign = await campaignsRepo(db).getById(campaignId);
  if (campaign.brand_id !== brandId) throw new PreconditionError("That campaign belongs to another brand");
  const ads = await adsRepo(db).listByCampaign(campaignId);
  const [variants, products] = await Promise.all([
    variantsRepo(db).listByAds(ads.map((a) => a.id)),
    productsRepo(db).getByIds([...new Set(ads.map((a) => a.product_id))]),
  ]);
  const publicUrl = storageClient(db).publicUrl;
  const titles = new Map(products.map((p) => [p.id, p.title]));
  const views: AdView[] = ads.map((ad) => ({
    id: ad.id,
    campaignId,
    position: ad.position,
    productId: ad.product_id,
    productTitle: titles.get(ad.product_id) ?? "",
    angle: ad.angle,
    headline: ad.headline,
    cta: ad.cta,
    variants: variants.filter((v) => v.ad_id === ad.id).map((v) => toVariantView(v, campaignId, publicUrl, now)),
  }));
  return { campaignId, ads: views };
}

/**
 * setVariantStatus (drawer): approve, reject, or back to draft. Approving goes through the database
 * function approve_variant, which un-approves the ad's previous winner in the same call (test 10).
 */
export async function setVariantStatus(brandId: string, variantId: string, status: ReviewStatus, db?: Db): Promise<BoardView["ads"][number]["variants"]> {
  const variant = await variantsRepo(db).getById(variantId);
  const ad = await adsRepo(db).getById(variant.ad_id);
  const campaign = await campaignsRepo(db).getById(ad.campaign_id);
  if (campaign.brand_id !== brandId) throw new PreconditionError("That variant belongs to another brand");
  if (variant.status === "generating" || variant.status === "failed" || !variant.image_path) {
    throw new PreconditionError("Only a finished image can be approved or rejected");
  }
  if (status === "approved") await variantsRepo(db).approve(variantId);
  else await variantsRepo(db).update(variantId, { status });
  const publicUrl = storageClient(db).publicUrl;
  return (await variantsRepo(db).listByAds([ad.id])).map((v) => toVariantView(v, campaign.id, publicUrl));
}

/**
 * reviewAds (agent tool): approve or reject each picked ad's newest version (the one its tile
 * shows). Every variant of a changed ad is reported, since approving un-approves the old winner.
 */
export async function reviewAds(
  brandId: string,
  campaignId: string,
  positions: "all" | number[],
  status: "approved" | "rejected",
  opts: { db?: Db; onVariant?: (part: VariantDataPart["data"]) => void } = {},
): Promise<{ results: PositionResult[] }> {
  const picked = await pickPositions(brandId, campaignId, positions, opts.db);
  const results: PositionResult[] = [];
  for (const { ad, newest, productTitle } of picked) {
    try {
      if (!newest) throw new PreconditionError("This ad has no version yet");
      const variants = await setVariantStatus(brandId, newest.id, status, opts.db);
      for (const v of variants) opts.onVariant?.({ ...v, productTitle, angle: ad.angle, position: ad.position });
      results.push({ position: ad.position, ok: true, version: newest.version, status });
    } catch (error) {
      if (!(error instanceof AppError)) console.error("[reviewAds]", ad.position, error);
      results.push({ position: ad.position, ok: false, error: error instanceof AppError ? error.message : "Something went wrong on our side." });
    }
  }
  return { results };
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
}

/**
 * GET /api/brands/[id]/export: a zip of the approved variants (one per ad at most, by the database
 * rule), for one campaign or all of the brand's campaigns. Null when nothing is approved yet.
 */
export async function exportApproved(brandId: string, campaignId: string | null, db?: Db): Promise<{ zip: Buffer; count: number } | null> {
  await brandsRepo(db).getById(brandId); // an unknown brand is a 404, not "nothing approved yet"
  const campaigns = campaignId ? [await campaignsRepo(db).getById(campaignId)] : await campaignsRepo(db).listByBrand(brandId);
  if (campaigns.some((c) => c.brand_id !== brandId)) throw new PreconditionError("That campaign belongs to another brand");
  const ads = (await Promise.all(campaigns.map((c) => adsRepo(db).listByCampaign(c.id)))).flat();
  const approved = (await variantsRepo(db).listByAds(ads.map((a) => a.id))).filter((v) => v.status === "approved" && v.image_path);
  if (approved.length === 0) return null;
  const products = new Map((await productsRepo(db).getByIds([...new Set(ads.map((a) => a.product_id))])).map((p) => [p.id, p.title]));
  const campaignNames = new Map(campaigns.map((c) => [c.id, c.name]));
  // Campaign numbers count oldest first, so adding a campaign doesn't renumber the others.
  const oldestFirst = [...campaigns].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const storage = storageClient(db);
  const zip = new JSZip();
  await Promise.all(
    approved.map(async (v) => {
      const ad = ads.find((a) => a.id === v.ad_id)!;
      // Numbered like the board ("Ad 3" → 03_…); with several campaigns, by campaign too ("2-03_…"),
      // since positions repeat across campaigns and two names must never collide in the zip.
      const number = String(ad.position).padStart(2, "0");
      const name = [campaigns.length > 1 ? `${oldestFirst.findIndex((c) => c.id === ad.campaign_id) + 1}-${number}` : number, slug(campaignNames.get(ad.campaign_id) ?? ""), slug(products.get(ad.product_id) ?? ""), slug(v.headline)]
        .filter(Boolean)
        .join("_");
      zip.file(`${name}.png`, await storage.download("ads", v.image_path!));
    }),
  );
  return { zip: await zip.generateAsync({ type: "nodebuffer", compression: "STORE" }), count: approved.length };
}
