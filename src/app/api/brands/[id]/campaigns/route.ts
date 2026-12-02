import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { listCampaigns } from "@/server/services/campaign";

// GET /api/brands/[id]/campaigns?session=<id> — the campaign switcher's list for one session, read
// by useCampaigns.

export async function GET(request: Request, ctx: RouteContext<"/api/brands/[id]/campaigns">) {
  const { id } = await ctx.params;
  const session = new URL(request.url).searchParams.get("session");
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(session).success) {
    return Response.json({ error: "ValidationError", message: "Expected a brand id and ?session=<id>" }, { status: 422 });
  }
  try {
    return Response.json(await listCampaigns(id, session!));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/brands/[id]/campaigns]", error);
    return Response.json({ error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." }, { status });
  }
}
