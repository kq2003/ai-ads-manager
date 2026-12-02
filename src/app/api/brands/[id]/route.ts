import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { getBrandKit } from "@/server/services/brand";

// GET /api/brands/[id] — the brand and its brand kit, read by useBrandKit (Technical Design section 4).

export async function GET(_request: Request, ctx: RouteContext<"/api/brands/[id]">) {
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "NotFoundError", message: "Brand not found" }, { status: 404 });
  }
  try {
    return Response.json(await getBrandKit(id));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/brands/[id]]", error);
    return Response.json(
      { error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." },
      { status },
    );
  }
}
