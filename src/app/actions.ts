"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { BrandKitInput as BrandKitInputSchema, UPLOAD_KINDS, type AssetView, type BrandKit, type BrandKitInput } from "@/lib/brand-kit";
import { saveBrandKit, startBrand, uploadAsset } from "@/server/services/brand";
import { CampaignInput as CampaignInputSchema, type CampaignInput, type CampaignView } from "@/lib/campaign";
import { saveCampaign } from "@/server/services/campaign";
import { currentSession, recordToolOutput } from "@/server/services/chat";
import { productViews } from "@/server/services/research";
import { REVIEW_STATUSES, VariantTextInput, type ReviewStatus, type VariantView } from "@/lib/ads";
import { editVariantText } from "@/server/services/generation";
import { setVariantStatus } from "@/server/services/review";

// Server actions: the API layer for button and form writes (Technical Design section 4).
// Each validates its input with zod and calls one service.

export type ActionState = { ok: false; message: string; value?: string } | null;

const StoreUrlInput = z.string().trim().min(1, "Paste your store URL, e.g. loopycases.com").max(300);

/** Home page form: open the brand for a store URL, creating it if it's new. */
export async function startBrandAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const raw = typeof formData.get("url") === "string" ? String(formData.get("url")) : "";
  const input = StoreUrlInput.safeParse(raw);
  // value: React resets the form after an action, so the typed URL comes back with the error.
  if (!input.success) return { ok: false, message: input.error.issues[0].message, value: raw };

  let brandId: string;
  try {
    brandId = (await startBrand(input.data)).brand.id;
  } catch (error) {
    if (error instanceof AppError) return { ok: false, message: error.message, value: raw };
    console.error("[startBrandAction]", error);
    return { ok: false, message: "Something went wrong on our side. Try again.", value: raw };
  }
  redirect(`/brands/${brandId}`);
}

export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

function failure(name: string, error: unknown): { ok: false; message: string } {
  if (error instanceof AppError) return { ok: false, message: error.message };
  console.error(`[${name}]`, error);
  return { ok: false, message: "Something went wrong on our side. Try again." };
}

const BrandId = z.string().uuid();

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  const field = issue.path.filter((p) => typeof p === "string").join(" ");
  return field && !issue.message.toLowerCase().includes(field.toLowerCase()) ? `${field}: ${issue.message}` : issue.message;
}

const ToolCallId = z.string().min(1).max(200);

/** "Looks right" on the brand kit card. Also records the card's result in the stored chat. */
export async function saveBrandKitAction(brandId: string, toolCallId: string, input: BrandKitInput): Promise<ActionResult<BrandKit>> {
  const id = BrandId.safeParse(brandId);
  const call = ToolCallId.safeParse(toolCallId);
  const values = BrandKitInputSchema.safeParse(input);
  if (!id.success || !call.success) return { ok: false, message: "Unknown brand" };
  if (!values.success) return { ok: false, message: firstIssue(values.error) };
  try {
    const kit = await saveBrandKit(id.data, values.data);
    await recordToolOutput((await currentSession(id.data)).id, call.data, { confirmed: true });
    return { ok: true, data: kit };
  } catch (error) {
    return failure("saveBrandKitAction", error);
  }
}

const UploadInput = z.object({
  brandId: z.string().uuid(),
  kind: z.enum(UPLOAD_KINDS),
  file: z.instanceof(File),
});

/** Logo, font or guide image upload (4 MB; next.config.ts raises the server action body limit). */
export async function uploadAssetAction(formData: FormData): Promise<ActionResult<AssetView>> {
  const input = UploadInput.safeParse({ brandId: formData.get("brandId"), kind: formData.get("kind"), file: formData.get("file") });
  if (!input.success) return { ok: false, message: "Choose a file to upload" };
  const { brandId, kind, file } = input.data;
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    return { ok: true, data: await uploadAsset(brandId, kind, { name: file.name, type: file.type, bytes }) };
  } catch (error) {
    return failure("uploadAssetAction", error);
  }
}

/** "Generate 4 ads" on the campaign card. */
export async function saveCampaignAction(brandId: string, toolCallId: string, input: CampaignInput): Promise<ActionResult<CampaignView>> {
  const id = BrandId.safeParse(brandId);
  const call = ToolCallId.safeParse(toolCallId);
  const values = CampaignInputSchema.safeParse(input);
  if (!id.success || !call.success) return { ok: false, message: "Unknown brand" };
  if (!values.success) return { ok: false, message: firstIssue(values.error) };
  let campaign: CampaignView;
  let sessionId: string;
  try {
    sessionId = (await currentSession(id.data)).id;
    campaign = await saveCampaign(id.data, sessionId, values.data);
  } catch (error) {
    return failure("saveCampaignAction", error);
  }
  // The card's result is stored with the chat right away, so the card can't be saved twice. The
  // campaign exists by now, so a failure here mustn't make the card offer "Generate 4 ads" again
  // and save a second campaign (review finding F5); the browser still sends the result to the agent.
  try {
    const products = await productTitles(id.data, campaign.productIds);
    await recordToolOutput(sessionId, call.data, { confirmed: true, campaignId: campaign.id, productTitles: products });
  } catch (error) {
    console.error("[saveCampaignAction] recording the card's result failed", error);
  }
  return { ok: true, data: campaign };
}

const VariantId = z.string().uuid();

/** Drawer: new headline / CTA, re-rendered over the stored scene. */
export async function editVariantTextAction(brandId: string, variantId: string, input: VariantTextInput): Promise<ActionResult<VariantView>> {
  const ids = z.tuple([BrandId, VariantId]).safeParse([brandId, variantId]);
  const text = VariantTextInput.safeParse(input);
  if (!ids.success) return { ok: false, message: "Unknown ad" };
  if (!text.success) return { ok: false, message: text.error.issues[0].message };
  try {
    return { ok: true, data: await editVariantText(brandId, variantId, text.data) };
  } catch (error) {
    return failure("editVariantTextAction", error);
  }
}

/** Drawer: Approve / Reject. Returns the ad's variants after the change. */
export async function setVariantStatusAction(brandId: string, variantId: string, status: ReviewStatus): Promise<ActionResult<VariantView[]>> {
  const ids = z.tuple([BrandId, VariantId]).safeParse([brandId, variantId]);
  const value = z.enum(REVIEW_STATUSES).safeParse(status);
  if (!ids.success || !value.success) return { ok: false, message: "Unknown ad or status" };
  try {
    return { ok: true, data: await setVariantStatus(brandId, variantId, value.data) };
  } catch (error) {
    return failure("setVariantStatusAction", error);
  }
}

async function productTitles(brandId: string, ids: string[]): Promise<string[]> {
  return (await productViews(brandId, { ids })).map((p) => p.title);
}
