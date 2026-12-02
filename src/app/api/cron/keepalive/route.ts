import { timingSafeEqual } from "node:crypto";
import { keepAlive } from "@/server/services/brand";

// GET /api/cron/keepalive — Vercel Cron calls this daily (vercel.json) so the free Supabase project
// doesn't pause for inactivity. Vercel sends "Authorization: Bearer <CRON_SECRET>"; anything else is 401.

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  // Read directly: env() validates every variable, and a different missing one would be reported
  // as "CRON_SECRET is not set".
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "Error", message: "CRON_SECRET is not set" }, { status: 500 });
  if (!sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "Unauthorized", message: "Unauthorized" }, { status: 401 });
  }
  try {
    return Response.json({ ok: true, ...(await keepAlive()) });
  } catch (error) {
    console.error("[GET /api/cron/keepalive]", error);
    return Response.json({ error: "Error", message: "Database query failed" }, { status: 500 });
  }
}
