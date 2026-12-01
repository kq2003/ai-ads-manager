import "server-only";
import type { AdView, BoardView, ReviewStatus } from "@/lib/ads";
import { PreconditionError } from "@/lib/errors";
import { adsRepo } from "../repositories/ads";
import { variantsRepo } from "../repositories/variants";
import { campaignsRepo } from "../repositories/campaigns";
import { productsRepo } from "../repositories/products";
import { storageClient } from "../clients/storage";
import { toVariantView } from "./generation";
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
