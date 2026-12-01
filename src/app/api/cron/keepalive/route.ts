import { requireEnv } from "@/server/env";
import { keepAlive } from "@/server/services/brand";

// GET /api/cron/keepalive — Vercel Cron calls this daily (vercel.json) so the free Supabase project
// doesn't pause for inactivity. Vercel sends "Authorization: Bearer <CRON_SECRET>"; anything else is 401.

export async function GET(request: Request) {
  let secret: string;
  try {
    secret = requireEnv("CRON_SECRET");
  } catch {
    return Response.json({ error: "Error", message: "CRON_SECRET is not set" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized", message: "Unauthorized" }, { status: 401 });
  }
  try {
    return Response.json({ ok: true, ...(await keepAlive()) });
  } catch (error) {
    console.error("[GET /api/cron/keepalive]", error);
    return Response.json({ error: "Error", message: "Database query failed" }, { status: 500 });
  }
}
