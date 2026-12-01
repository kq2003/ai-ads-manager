import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

// Before a local run, remove the brands the tests create, so each run starts from the empty state.
// Only ever touches the local stack: refuses unless the Supabase URL is 127.0.0.1.
export const TEST_STORES = ["https://loopycases.com", "https://example.com"];

export default async function globalSetup() {
  if (process.env.E2E_BASE_URL) return; // remote runs don't reset anything
  const status = JSON.parse(execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" })) as Record<string, string>;
  if (!status.API_URL?.startsWith("http://127.0.0.1")) throw new Error("e2e reset refused: Supabase URL is not local");
  const db = createClient(status.API_URL, status.SECRET_KEY, { auth: { persistSession: false } });
  const { error } = await db.from("brands").delete().in("store_url", TEST_STORES);
  if (error) throw new Error(`e2e reset failed: ${error.message}`);
}
