import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { LIMITS } from "../limits";
import { listProducts, readProductPages, researchStore } from "../services/research";
import { runTool } from "./result";

// Agent tools: thin wrappers that validate input (zod) and call one service each (Technical Design
// section 3). The brand id comes from the route, never from the model.

export function buildTools({ brandId }: { brandId: string }) {
  return {
    researchStore: tool({
      description:
        "Research the brand's store: read its product catalog, logo, colors, fonts and homepage, and write its voice, value proposition and audience. Call once per brand unless the user asks to research again.",
      inputSchema: z.object({}),
      execute: () => runTool("researchStore", () => researchStore(brandId)),
    }),

    readProductPages: tool({
      description: `Read up to ${LIMITS.productPagesPerResearch} product page URLs the user gave you and save those products. Only use URLs the user pasted.`,
      inputSchema: z.object({ urls: z.array(z.string().url()).min(1).max(LIMITS.productPagesPerResearch) }),
      execute: ({ urls }) => runTool("readProductPages", () => readProductPages(brandId, urls)),
    }),

    listProducts: tool({
      description: "Search the brand's saved catalog by title. Returns id, title, price and whether a real sale is on.",
      inputSchema: z.object({
        search: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      execute: ({ search, limit }) =>
        runTool("listProducts", async () => ({
          products: (await listProducts(brandId, search, limit ?? 24)).map((p) => ({
            id: p.id,
            title: p.title,
            price: p.price,
            onSale: p.compare_at_price !== null,
            available: p.available,
          })),
        })),
    }),
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
