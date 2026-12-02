import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { listCampaigns } from "@/server/services/campaign";

// GET /api/brands/[id]/campaigns — the campaign switcher's list, read by useCampaigns.

export async function GET(_request: Request, ctx: RouteContext<"/api/brands/[id]/campaigns">) {
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "NotFoundError", message: "Brand not found" }, { status: 404 });
  }
  try {
    return Response.json(await listCampaigns(id));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/brands/[id]/campaigns]", error);
    return Response.json({ error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." }, { status });
  }
}
