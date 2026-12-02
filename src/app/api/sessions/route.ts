import { z } from "zod";
import { httpStatusFor } from "@/lib/errors";
import { listSessions } from "@/server/services/chat";

// GET /api/sessions?brand=<id> — the sidebar's chats, newest first, optionally one store's.

export async function GET(request: Request) {
  const brand = new URL(request.url).searchParams.get("brand");
  if (brand !== null && !z.string().uuid().safeParse(brand).success) {
    return Response.json({ error: "ValidationError", message: "Expected ?brand=<id>" }, { status: 422 });
  }
  try {
    return Response.json(await listSessions(brand ?? undefined));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/sessions]", error);
    return Response.json({ error: "Error", message: status >= 500 ? "Couldn't load your chats" : error instanceof Error ? error.message : "Error" }, { status });
  }
}
