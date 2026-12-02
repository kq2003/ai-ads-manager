import "server-only";
import { z } from "zod";

// Server-only configuration. Values come from Vercel's env vars (or .env.local locally) and are
// checked once, on first use, so a missing key fails loudly instead of deep inside a request.
const EnvSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SECRET_KEY: z.string().min(1),
  AI_GATEWAY_API_KEY: z.string().min(1).optional(),
  FIRECRAWL_API_KEY: z.string().min(1).optional(),
  CRON_SECRET: z.string().min(1).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

export function env(): Env {
  cached ??= EnvSchema.parse(process.env);
  return cached;
}

export function requireEnv<K extends keyof Env>(key: K): NonNullable<Env[K]> {
  const value = env()[key];
  if (!value) throw new Error(`${key} is not set`);
  return value as NonNullable<Env[K]>;
}
