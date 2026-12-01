import "server-only";
import type { AdView, BoardView } from "@/lib/ads";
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
