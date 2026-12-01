import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { LIMITS } from "../limits";
import { BrandKitPatch } from "@/lib/brand-kit";
import { listProducts, readProductPages, researchStore, toProductView } from "../services/research";
import { updateBrandKit } from "../services/brand";
import { defaultGenerationDeps, generateAds, regenerateVariant } from "../services/generation";
import type { VariantDataPart } from "@/lib/ads";
import { runTool } from "./result";

// Agent tools: thin wrappers that validate input (zod) and call one service each (Technical Design
// section 3). The brand id comes from the route, never from the model.

/** Sends a data-variant part into the chat stream; the route connects it to the stream writer. */
export type VariantEmitter = { emit: (part: VariantDataPart) => void };

export function buildTools({ brandId, stream = { emit: () => {} } }: { brandId: string; stream?: VariantEmitter }) {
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
          products: (await listProducts(brandId, search, limit ?? 24)).map((p) => toProductView(p)).map((p) => ({
            id: p.id,
            title: p.title,
            price: p.price,
            onSale: p.onSale,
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

    // Stop card 2 (Product & UX Design, step 4). No execute: the browser renders the campaign card
    // prefilled with these suggestions; "Generate 4 ads" saves it (saveCampaign) and returns the id.
    confirmCampaign: tool({
      description:
        "Show the campaign card, prefilled with your suggestions, and wait for the user to confirm it. Suggest 1–6 products by id (from listProducts), a short campaign name and goal. Never suggest an offer or discount; the user types one if there is one. Call once the brand kit is confirmed, and again when the user asks for a new campaign.",
      inputSchema: z.object({
        name: z.string().max(80).describe("Short campaign name, e.g. 'Holiday gifting'"),
        goal: z.string().max(160).optional().describe("What the campaign is for, one short phrase"),
        productIds: z.array(z.string().uuid()).min(1).max(6).describe("Suggested products, ids from listProducts"),
        cta: z.string().max(24).optional().describe("Button text; default 'Shop now'"),
      }),
      // What the user saved on the card is final; productTitles says what they kept or changed.
      outputSchema: z.object({ confirmed: z.boolean(), campaignId: z.string().optional(), productTitles: z.array(z.string()).optional() }),
    }),

    generateAds: tool({
      description:
        "Generate 4 ads for a confirmed campaign: writes each ad's copy, then makes the 4 images in parallel. The board shows each ad as it finishes. Call once per confirmed campaign, with the campaignId confirmCampaign returned.",
      inputSchema: z.object({ campaignId: z.string().uuid() }),
      execute: ({ campaignId }) =>
        runTool("generateAds", () =>
          generateAds(brandId, campaignId, {
            ...defaultGenerationDeps,
            onVariant: (data) => stream.emit({ type: "data-variant", id: data.id, data }),
          }),
        ),
    }),

    regenerateVariant: tool({
      description:
        "Make a new version of one ad from the user's feedback (or a plain retry when there is none). Use the variant id from the user's message exactly. The new version appears next to the old one; the old one is kept.",
      inputSchema: z.object({
        variantId: z.string().uuid(),
        feedback: z.string().max(LIMITS.feedbackChars).optional().describe("The user's words about what to change, as they wrote them"),
        guideAssetId: z.string().uuid().optional().describe("Only if the user's message names a guide image id"),
        guideStrength: z.enum(["loose", "balanced", "close"]).optional(),
      }),
      execute: ({ variantId, feedback, guideAssetId, guideStrength }) =>
        runTool("regenerateVariant", () =>
          regenerateVariant(
            brandId,
            variantId,
            { feedback, guideAssetId, guideStrength },
            { ...defaultGenerationDeps, onVariant: (data) => stream.emit({ type: "data-variant", id: data.id, data }) },
          ),
        ),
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
