import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { exportApproved } from "@/server/services/review";

// GET /api/brands/[id]/export?campaign=<id> — zip of the approved variants ("Download approved").
// Without ?campaign, every campaign of the brand.

export async function GET(request: Request, ctx: RouteContext<"/api/brands/[id]/export">) {
  const { id } = await ctx.params;
  const campaign = new URL(request.url).searchParams.get("campaign");
  if (!z.string().uuid().safeParse(id).success || (campaign !== null && !z.string().uuid().safeParse(campaign).success)) {
    return Response.json({ error: "ValidationError", message: "Expected a brand id and an optional ?campaign=<id>" }, { status: 422 });
  }
  try {
    const result = await exportApproved(id, campaign);
    if (!result) return Response.json({ error: "NotFoundError", message: "No approved ads yet. Approve one in the review drawer first." }, { status: 404 });
    return new Response(new Uint8Array(result.zip), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="approved-ads-${new Date().toISOString().slice(0, 10)}.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/brands/[id]/export]", error);
    return Response.json({ error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." }, { status });
  }
}
