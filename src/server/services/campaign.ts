import "server-only";
import { NotFoundError, PreconditionError, ValidationError } from "@/lib/errors";
import type { CampaignValues, CampaignView, GuideStrength } from "@/lib/campaign";
import { brandsRepo } from "../repositories/brands";
import { campaignsRepo, type CampaignRow } from "../repositories/campaigns";
import { sessionsRepo } from "../repositories/sessions";
import { productsRepo } from "../repositories/products";
import { assetsRepo } from "../repositories/assets";
import { adsRepo } from "../repositories/ads";
import { variantsRepo } from "../repositories/variants";
import type { Db } from "../db";

// Campaign service (Technical Design section 1.4): campaigns and campaign_products.

function toView(row: CampaignRow, productIds: string[]): CampaignView {
  return {
    id: row.id,
    name: row.name,
    goal: row.goal,
    offer: row.offer,
    cta: row.cta,
    styleTemplate: row.style_template,
    guideStrength: row.guide_strength as GuideStrength | null,
    hasGuideImage: row.guide_asset_id !== null,
    productIds,
    createdAt: row.created_at,
  };
}

/**
 * "Generate 4 ads" on the campaign card: a campaigns row in the session plus one campaign_products
 * row per product (test 32). Refuses before the brand kit is confirmed, and a session, products or a
 * guide image from another brand.
 */
export async function saveCampaign(brandId: string, sessionId: string, values: CampaignValues, db?: Db, toolCallId: string | null = null): Promise<CampaignView> {
  const brand = await brandsRepo(db).getById(brandId);
  if (brand.research_status !== "ready") throw new PreconditionError("Confirm the brand kit before setting up a campaign");
  const session = await sessionsRepo(db).getById(sessionId);
  if (session.brand_id !== brandId) throw new PreconditionError("That chat belongs to another store");
  // One campaign per card (PR B review #4): saving the same card again returns the one it saved.
  const repo = campaignsRepo(db);
  const saved = toolCallId ? await repo.findByToolCall(sessionId, toolCallId) : null;
  if (saved) return toView(saved, await repo.productIds(saved.id));
  const productIds = [...new Set(values.productIds)];
  if (productIds.length < 1 || productIds.length > 6) throw new ValidationError("Pick 1 to 6 products");
  const products = await productsRepo(db).getByIds(productIds);
  if (products.length !== productIds.length || products.some((p) => p.brand_id !== brandId)) {
    throw new ValidationError("Some of those products aren't in this brand's catalog");
  }
  if (values.guideAssetId) {
    let guide;
    try {
      guide = await assetsRepo(db).getById(values.guideAssetId);
    } catch (error) {
      if (error instanceof NotFoundError) throw new ValidationError("That guide image wasn't found");
      throw error;
    }
    if (guide.brand_id !== brandId) throw new ValidationError("That guide image belongs to another brand");
    if (guide.kind !== "guide_image") throw new ValidationError("That file isn't a guide image");
  }
  const insert = () =>
    repo.insertWithProducts(
      {
        brand_id: brandId,
        session_id: sessionId,
        tool_call_id: toolCallId,
        name: values.name,
        goal: values.goal,
        offer: values.offer,
        cta: values.cta,
        style_template: values.styleTemplate,
        guide_asset_id: values.guideAssetId,
        guide_strength: values.guideAssetId ? (values.guideStrength ?? "balanced") : null,
      },
      productIds,
    );
  const row = await insert().catch(async (error: { code?: string }) => {
    // Two saves of the same card at once: the second insert hits the unique key; return the first.
    const first = error?.code === "23505" && toolCallId ? await repo.findByToolCall(sessionId, toolCallId) : null;
    if (first) return first;
    throw error;
  });
  return toView(row, await repo.productIds(row.id));
}

/** The agent's ad tools act only on campaigns of the chat they run in (PR C review #5). */
export async function campaignOfSession(campaignId: string, sessionId: string, db?: Db): Promise<CampaignRow> {
  const campaign = await campaignsRepo(db).getById(campaignId);
  if (campaign.session_id !== sessionId) throw new PreconditionError("That campaign is in another chat");
  return campaign;
}

/** The same check for a variant id (the ad window's "Regenerate variant <id>" message). */
export async function variantOfSession(variantId: string, sessionId: string, db?: Db): Promise<void> {
  const variant = await variantsRepo(db).getById(variantId);
  const ad = await adsRepo(db).getById(variant.ad_id);
  await campaignOfSession(ad.campaign_id, sessionId, db);
}

/** The campaign switcher's list: this session's campaigns, newest first (Kai, 12-02). */
export async function listCampaigns(brandId: string, sessionId: string, db?: Db): Promise<CampaignView[]> {
  const session = await sessionsRepo(db).getById(sessionId);
  if (session.brand_id !== brandId) throw new PreconditionError("That chat belongs to another store");
  const repo = campaignsRepo(db);
  const rows = await repo.listBySession(sessionId);
  const products = await repo.productIdsFor(rows.map((r) => r.id));
  return rows.map((row) => toView(row, products.get(row.id) ?? []));
}

export async function getCampaign(campaignId: string, db?: Db): Promise<CampaignView> {
  const repo = campaignsRepo(db);
  const row = await repo.getById(campaignId);
  return toView(row, await repo.productIds(campaignId));
}
