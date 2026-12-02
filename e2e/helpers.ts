// Shared by the end-to-end specs: they reopen a store's latest session through its old /brands/<id>
// link (it redirects to the newest session), because a new chat would start a new session.
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

export function localDb() {
  const status = JSON.parse(execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" })) as Record<string, string>;
  return createClient(status.API_URL, status.SECRET_KEY, { auth: { persistSession: false } });
}

/** Opens the newest session of the store with this URL, e.g. "https://loopycases.com". */
export async function openStore(page: Page, storeUrl: string) {
  const { data, error } = await localDb().from("brands").select("id").eq("store_url", storeUrl).single();
  if (error) throw error;
  await page.goto(`/brands/${data.id}`);
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}/);
}
