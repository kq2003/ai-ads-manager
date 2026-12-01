import { z } from "zod";
import { httpStatusFor } from "@/lib/errors";
import { getBoard } from "@/server/services/review";

// GET /api/brands/[id]/board?campaign=<id> — a campaign's ads and variants, read by useBoard
// (Technical Design section 4).

export async function GET(request: Request, ctx: RouteContext<"/api/brands/[id]/board">) {
  const { id } = await ctx.params;
  const campaign = new URL(request.url).searchParams.get("campaign");
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(campaign).success) {
    return Response.json({ error: "ValidationError", message: "Expected a brand id and ?campaign=<id>" }, { status: 422 });
  }
  try {
    return Response.json(await getBoard(id, campaign!));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/brands/[id]/board]", error);
    return Response.json({ error: error instanceof Error ? error.name : "Error", message: error instanceof Error ? error.message : "Unknown error" }, { status });
  }
}
