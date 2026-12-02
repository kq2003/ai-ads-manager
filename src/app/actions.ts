"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import type { SessionView } from "@/lib/sessions";
import {
  BrandKitInput as BrandKitInputSchema,
  SUGGESTABLE_FIELDS,
  UPLOAD_KINDS,
  type AssetView,
  type BrandKit,
  type BrandKitInput,
  type SuggestableField,
} from "@/lib/brand-kit";
import { deleteSession, recordToolOutput, renameSession, startSession } from "@/server/services/chat";
import { logoColors, saveBrandKit, uploadAsset } from "@/server/services/brand";
import { researchAgain, suggestBrandField, type ResearchAgainSummary } from "@/server/services/research";
import { CampaignInput as CampaignInputSchema, type CampaignInput, type CampaignView } from "@/lib/campaign";
import { saveCampaign } from "@/server/services/campaign";
import { retryVariant } from "@/server/services/generation";
import type { VariantView } from "@/lib/ads";

// Server actions: the API layer for button and form writes (Technical Design section 4).
// Each validates its input with zod and calls one service.

export type ActionState = { ok: false; message: string; value?: string } | null;
export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

function failure(name: string, error: unknown): { ok: false; message: string } {
  if (error instanceof AppError) return { ok: false, message: error.message };
  console.error(`[${name}]`, error);
  return { ok: false, message: "Something went wrong on our side. Try again." };
}

const StoreUrlInput = z.string().trim().min(1, "Paste your store URL, e.g. loopycases.com").max(300);
const Id = z.string().uuid();

/**
 * The new-chat screen: a store URL (new or known) or one of the user's stores, then a new session.
 * `value` brings the typed URL back with an error, because React resets the form after an action.
 */
export async function startSessionAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const brandId = formData.get("brandId");
  const raw = typeof formData.get("url") === "string" ? String(formData.get("url")) : "";
  let sessionId: string;
  try {
    if (typeof brandId === "string" && brandId) {
      const id = Id.safeParse(brandId);
      if (!id.success) return { ok: false, message: "Unknown store" };
      sessionId = (await startSession({ brandId: id.data })).session.id;
    } else {
      const input = StoreUrlInput.safeParse(raw);
      if (!input.success) return { ok: false, message: input.error.issues[0].message, value: raw };
      sessionId = (await startSession({ url: input.data })).session.id;
    }
  } catch (error) {
    return { ...failure("startSessionAction", error), value: raw };
  }
  redirect(`/sessions/${sessionId}`);
}

/** Sidebar ⋯ → Rename. */
export async function renameSessionAction(sessionId: string, title: string): Promise<ActionResult<SessionView>> {
  const id = Id.safeParse(sessionId);
  const value = z.string().trim().min(1, "Give the chat a name").max(80).safeParse(title);
  if (!id.success) return { ok: false, message: "Unknown chat" };
  if (!value.success) return { ok: false, message: value.error.issues[0].message };
  try {
    return { ok: true, data: await renameSession(id.data, value.data) };
  } catch (error) {
    return failure("renameSessionAction", error);
  }
}

/** Sidebar ⋯ → Delete (after the confirmation dialog). */
export async function deleteSessionAction(sessionId: string): Promise<ActionResult<null>> {
  const id = Id.safeParse(sessionId);
  if (!id.success) return { ok: false, message: "Unknown chat" };
  try {
    await deleteSession(id.data);
    return { ok: true, data: null };
  } catch (error) {
    return failure("deleteSessionAction", error);
  }
}

const BrandId = z.string().uuid();

/** "Looks right" on the brand kit card. */
function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  const field = issue.path.filter((p) => typeof p === "string").join(" ");
  return field && !issue.message.toLowerCase().includes(field.toLowerCase()) ? `${field}: ${issue.message}` : issue.message;
}

const ToolCall = z.object({ sessionId: z.string().uuid(), toolCallId: z.string().min(1).max(200) });

/**
 * "Looks right" on the brand kit card. Also writes the card's result into the stored chat, so a lost
 * continuation request can't leave the card unanswered (shown again after a reload). Two services
 * (brand, chat), because the card is both a brand kit edit and a chat step.
 */
export async function saveBrandKitAction(brandId: string, card: { sessionId: string; toolCallId: string }, input: BrandKitInput): Promise<ActionResult<BrandKit>> {
  const id = BrandId.safeParse(brandId);
  const call = ToolCall.safeParse(card);
  const values = BrandKitInputSchema.safeParse(input);
  if (!id.success || !call.success) return { ok: false, message: "Unknown brand" };
  if (!values.success) return { ok: false, message: firstIssue(values.error) };
  try {
    const kit = await saveBrandKit(id.data, values.data);
    await recordToolOutput(call.data.sessionId, call.data.toolCallId, { confirmed: true });
    return { ok: true, data: kit };
  } catch (error) {
    return failure("saveBrandKitAction", error);
  }
}

/** "Add color": the logo's most common colors. */
export async function logoColorsAction(brandId: string, logoAssetId: string | null): Promise<ActionResult<string[]>> {
  const ids = z.tuple([BrandId, Id.nullable()]).safeParse([brandId, logoAssetId]);
  if (!ids.success) return { ok: false, message: "Unknown brand" };
  try {
    return { ok: true, data: await logoColors(ids.data[0], ids.data[1]) };
  } catch (error) {
    return failure("logoColorsAction", error);
  }
}

/** Suggest with AI next to one brand kit field. */
export async function suggestBrandFieldAction(brandId: string, field: SuggestableField, current: string): Promise<ActionResult<string>> {
  const input = z.tuple([BrandId, z.enum(SUGGESTABLE_FIELDS), z.string().max(400)]).safeParse([brandId, field, current]);
  if (!input.success) return { ok: false, message: "Unknown field" };
  try {
    return { ok: true, data: await suggestBrandField(...input.data) };
  } catch (error) {
    return failure("suggestBrandFieldAction", error);
  }
}

/** Research again on the Brand kit tab: refreshes the catalog and homepage text; keeps the brand kit. */
export async function researchAgainAction(brandId: string): Promise<ActionResult<ResearchAgainSummary>> {
  const id = BrandId.safeParse(brandId);
  if (!id.success) return { ok: false, message: "Unknown brand" };
  try {
    return { ok: true, data: await researchAgain(id.data) };
  } catch (error) {
    return failure("researchAgainAction", error);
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
export async function saveCampaignAction(brandId: string, sessionId: string, input: CampaignInput): Promise<ActionResult<CampaignView>> {
  const ids = z.tuple([BrandId, Id]).safeParse([brandId, sessionId]);
  const values = CampaignInputSchema.safeParse(input);
  if (!ids.success) return { ok: false, message: "Unknown store or chat" };
  if (!values.success) return { ok: false, message: values.error.issues[0].message };
  try {
    return { ok: true, data: await saveCampaign(ids.data[0], ids.data[1], values.data) };
  } catch (error) {
    return failure("saveCampaignAction", error);
  }
}

/** Retry on a failed tile (Kai, 12-02): runs that ad's image again; resolves when it's done. */
export async function retryVariantAction(brandId: string, variantId: string): Promise<ActionResult<VariantView>> {
  const ids = z.tuple([BrandId, Id]).safeParse([brandId, variantId]);
  if (!ids.success) return { ok: false, message: "Unknown ad" };
  try {
    return { ok: true, data: await retryVariant(ids.data[0], ids.data[1]) };
  } catch (error) {
    return failure("retryVariantAction", error);
  }
}
