"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { BrandKitInput as BrandKitInputSchema, UPLOAD_KINDS, type AssetView, type BrandKit, type BrandKitInput } from "@/lib/brand-kit";
import { saveBrandKit, startBrand, uploadAsset } from "@/server/services/brand";
import { CampaignInput as CampaignInputSchema, type CampaignInput, type CampaignView } from "@/lib/campaign";
import { saveCampaign } from "@/server/services/campaign";
import { REVIEW_STATUSES, VariantTextInput, type ReviewStatus, type VariantView } from "@/lib/ads";
import { editVariantText } from "@/server/services/generation";
import { setVariantStatus } from "@/server/services/review";

// Server actions: the API layer for button and form writes (Technical Design section 4).
// Each validates its input with zod and calls one service.

export type ActionState = { ok: false; message: string } | null;

const StoreUrlInput = z.string().trim().min(1, "Paste your store URL, e.g. loopycases.com").max(300);

/** Home page form: open the brand for a store URL, creating it if it's new. */
export async function startBrandAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const input = StoreUrlInput.safeParse(formData.get("url"));
  if (!input.success) return { ok: false, message: input.error.issues[0].message };

  let brandId: string;
  try {
    brandId = (await startBrand(input.data)).brand.id;
  } catch (error) {
    if (error instanceof AppError) return { ok: false, message: error.message };
    console.error("[startBrandAction]", error);
    return { ok: false, message: "Something went wrong on our side. Try again." };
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

/** "Looks right" on the brand kit card. */
export async function saveBrandKitAction(brandId: string, input: BrandKitInput): Promise<ActionResult<BrandKit>> {
  const id = BrandId.safeParse(brandId);
  const values = BrandKitInputSchema.safeParse(input);
  if (!id.success) return { ok: false, message: "Unknown brand" };
  if (!values.success) return { ok: false, message: values.error.issues[0].message };
  try {
    return { ok: true, data: await saveBrandKit(id.data, values.data) };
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
export async function saveCampaignAction(brandId: string, input: CampaignInput): Promise<ActionResult<CampaignView>> {
  const id = BrandId.safeParse(brandId);
  const values = CampaignInputSchema.safeParse(input);
  if (!id.success) return { ok: false, message: "Unknown brand" };
  if (!values.success) return { ok: false, message: values.error.issues[0].message };
  try {
    return { ok: true, data: await saveCampaign(id.data, values.data) };
  } catch (error) {
    return failure("saveCampaignAction", error);
  }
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
