"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import type { SessionView } from "@/lib/sessions";
import { BrandKitInput as BrandKitInputSchema, UPLOAD_KINDS, type AssetView, type BrandKit, type BrandKitInput } from "@/lib/brand-kit";
import { deleteSession, renameSession, startSession } from "@/server/services/chat";
import { saveBrandKit, uploadAsset } from "@/server/services/brand";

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
