import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { LIMITS } from "../limits";
import { BrandKitPatch } from "@/lib/brand-kit";
import { listProducts, readProductPages, researchStore } from "../services/research";
import { updateBrandKit } from "../services/brand";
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

    // Stop card 1 (Product & UX Design, step 3). No execute: the stream stops and the browser
    // renders the brand kit card. "Looks right" saves the edits (saveBrandKit), then sends the
    // result back with addToolOutput, and the agent continues.
    confirmBrandKit: tool({
      description:
        "Show the user the brand kit card (logo, colors, fonts, voice, value proposition, audience) and wait until they confirm it. Call after research finishes, and again if the user asks to review the brand kit.",
      inputSchema: z.object({
        note: z.string().max(200).optional().describe("One short line shown above the card, e.g. what to double-check"),
      }),
      outputSchema: z.object({ confirmed: z.boolean() }),
    }),

    updateBrandKit: tool({
      description:
        "Change brand kit fields the user asked for in the chat (name, colors as 6-digit hex, fonts, voice, valueProp, audience). Only send the fields that change; for fonts, only the font that changes (heading or body). colors replaces the whole list, so include the colors to keep (the current ones are in your instructions).",
      inputSchema: BrandKitPatch.omit({ logoAssetId: true }),
      execute: (patch) =>
        runTool("updateBrandKit", async () => {
          const kit = await updateBrandKit(brandId, patch);
          return { changed: Object.keys(patch), name: kit.name, colors: kit.colors, fonts: kit.fonts, voice: kit.voice, valueProp: kit.valueProp, audience: kit.audience };
        }),
    }),
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
