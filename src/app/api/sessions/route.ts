import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { listSessions } from "@/server/services/chat";

// GET /api/sessions?brand=<id> — the sidebar's sessions, newest activity first, optionally one
// store's only (Technical Design section 4).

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
    return Response.json(
      { error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." },
      { status },
    );
  }
}
