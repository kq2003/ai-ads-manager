import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { env } from "./env";

// The one Supabase client the server uses. It holds the secret key (service_role, which bypasses
// RLS), so only the repository layer and the Storage client may import it.
export type Db = SupabaseClient<Database>;

let client: Db | undefined;

export function serverDb(): Db {
  client ??= createClient<Database>(env().SUPABASE_URL, env().SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
