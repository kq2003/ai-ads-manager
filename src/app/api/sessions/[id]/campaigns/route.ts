import { z } from "zod";
import { httpStatusFor } from "@/lib/errors";
import { listCampaigns } from "@/server/services/campaign";

// GET /api/sessions/[id]/campaigns — the campaign switcher's list (this session's campaigns),
// read by useCampaigns.

export async function GET(_request: Request, ctx: RouteContext<"/api/sessions/[id]/campaigns">) {
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "NotFoundError", message: "Chat not found" }, { status: 404 });
  }
  try {
    return Response.json(await listCampaigns(id));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/sessions/[id]/campaigns]", error);
    return Response.json({ error: error instanceof Error ? error.name : "Error", message: status >= 500 ? "Couldn't load campaigns" : error instanceof Error ? error.message : "Error" }, { status });
  }
}
