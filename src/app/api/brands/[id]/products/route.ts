import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { productViews } from "@/server/services/research";

// GET /api/brands/[id]/products?q=…  or  ?ids=a,b — catalog search for the product picker
// (Technical Design section 4), read by useProducts.

const Query = z.object({
  q: z.string().trim().max(80).optional(),
  ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean) : undefined))
    .pipe(z.array(z.string().uuid()).max(12).optional()),
});

export async function GET(request: Request, ctx: RouteContext<"/api/brands/[id]/products">) {
  const { id } = await ctx.params;
  const params = new URL(request.url).searchParams;
  const query = Query.safeParse({ q: params.get("q") ?? undefined, ids: params.get("ids") ?? undefined });
  if (!z.string().uuid().safeParse(id).success || !query.success) {
    return Response.json({ error: "ValidationError", message: "Expected a brand id and ?q= or ?ids=" }, { status: 422 });
  }
  try {
    return Response.json(await productViews(id, query.data));
  } catch (error) {
    const status = httpStatusFor(error);
    if (status >= 500) console.error("[GET /api/brands/[id]/products]", error);
    return Response.json({ error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." }, { status });
  }
}
