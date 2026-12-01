"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { startBrand } from "@/server/services/brand";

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
