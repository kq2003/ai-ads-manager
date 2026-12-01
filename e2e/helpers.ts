import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

// Shared by the specs. They run in order (01, 02, 03) against one local database.

export function localDb() {
  const status = JSON.parse(execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" })) as Record<string, string>;
  return createClient(status.API_URL, status.SECRET_KEY, { auth: { persistSession: false } });
}

/** The session where 01-chat-home researched Loopy (and confirmed its brand kit). */
export async function loopyResearchSessionId(): Promise<string> {
  const { data, error } = await localDb()
    .from("chat_messages")
    .select("session_id, message")
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) throw error;
  const row = data?.find((r) => JSON.stringify(r.message).includes("Research https://loopycases.com"));
  if (!row) throw new Error("No Loopy research session: run 01-chat-home.spec.ts first");
  return row.session_id as string;
}

export async function openLoopy(page: Page) {
  const id = await loopyResearchSessionId();
  await page.goto(`/sessions/${id}`);
  await expect(page.getByRole("region", { name: "Agent chat" })).toBeVisible();
}
