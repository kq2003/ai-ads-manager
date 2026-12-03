import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { LIMITS } from "../limits";
import { BrandKitPatch } from "@/lib/brand-kit";
import { listProducts, readProductPages, researchStore, toProductView } from "../services/research";
import { updateBrandKit } from "../services/brand";
import { defaultGenerationDeps, editAds, generateAds, listAds, regenerateAds, regenerateVariant } from "../services/generation";
import { campaignOfSession, variantOfSession } from "../services/campaign";
import { reviewAds } from "../services/review";
import { NotFoundError, PreconditionError } from "@/lib/errors";
import type { VariantDataPart } from "@/lib/ads";
import { runTool } from "./result";

// Agent tools: thin wrappers that validate input (zod) and call one service each (Technical Design
// section 3). The brand and session ids come from the route, never from the model. Ads are named by
// board position ("ad 2"), never by id (Kai, 12-02).

/** Sends a data-variant part into the chat stream; the route connects it to the stream writer. */
export type VariantEmitter = { emit: (part: VariantDataPart) => void };

const Positions = z
  .union([z.literal("all"), z.array(z.number().int().min(1).max(99)).min(1).max(40)])
  .describe('"all" for every ad listAds returns, or board positions like [2] or [1, 3]');
const CampaignArg = z
  .string()
  .uuid()
  .optional()
  .describe("Only the campaignId confirmCampaign returned in this conversation, when it differs from the campaign on the board");

export function buildTools({
  brandId,
  sessionId,
  campaignId: selected = null,
  stream = { emit: () => {} },
}: {
  brandId: string;
  sessionId: string;
  /** The campaign the board shows (the chat request's campaignId). */
  campaignId?: string | null;
  stream?: VariantEmitter;
}) {
  const emit = (data: VariantDataPart["data"]) => stream.emit({ type: "data-variant", id: data.id, data });
  /** The campaign a tool acts on: the one named, else the one on the board; always this chat's. */
  const campaignFor = async (named?: string) => {
    const id = named ?? selected;
    if (!id) throw new PreconditionError("No campaign is open on the board; ask the user to pick one or set one up");
    // An unknown id is left to the service, so its own guard order stays (test 22).
    await campaignOfSession(id, sessionId).catch((error) => {
      if (!(error instanceof NotFoundError)) throw error;
    });
    return id;
  };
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
          products: (await listProducts(brandId, search, limit ?? 24)).map(toProductView).map((p) => ({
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
        runTool("generateAds", async () => generateAds(brandId, await campaignFor(campaignId), { ...defaultGenerationDeps, onVariant: emit })),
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
        runTool("regenerateVariant", async () => {
          await variantOfSession(variantId, sessionId);
          return regenerateVariant(brandId, variantId, { feedback, guideAssetId, guideStrength }, { ...defaultGenerationDeps, onVariant: emit });
        }),
    }),

    listAds: tool({
      description:
        "List the campaign's ads in board order: position (ad 1 is the first tile), product, angle, headline, CTA, status and version. Call it before acting on specific ads, so 'ad 2' means the tile the user sees.",
      inputSchema: z.object({ campaignId: CampaignArg }),
      execute: ({ campaignId }) => runTool("listAds", async () => ({ ads: await listAds(brandId, await campaignFor(campaignId)) })),
    }),

    regenerateAds: tool({
      description:
        "Make a new version of ads by board position from the user's feedback, all at once in parallel. Each new version is linked to the ad's newest one; the old ones are kept. Use for chat requests like 'regenerate all four, darker' or 'redo ad 3'.",
      inputSchema: z.object({
        positions: Positions,
        feedback: z.string().max(LIMITS.feedbackChars).optional().describe("The user's words about what to change, as they wrote them"),
        guideAssetId: z.string().uuid().optional().describe("Only if the user's message names a guide image id"),
        guideStrength: z.enum(["loose", "balanced", "close"]).optional(),
        campaignId: CampaignArg,
      }),
      execute: ({ positions, feedback, guideAssetId, guideStrength, campaignId }) =>
        runTool("regenerateAds", async () =>
          regenerateAds(brandId, await campaignFor(campaignId), positions, { feedback, guideAssetId, guideStrength }, { ...defaultGenerationDeps, onVariant: emit }),
        ),
    }),

    editAds: tool({
      description:
        "Change the headline and/or CTA button text of ads by board position. Redraws the text over the same image (no new image, no new version). Headlines: 6 words or fewer.",
      inputSchema: z.object({
        edits: z
          .array(z.object({ position: z.number().int().min(1).max(99), headline: z.string().max(80).optional(), cta: z.string().max(40).optional() }))
          .min(1)
          .max(40),
        campaignId: CampaignArg,
      }),
      execute: ({ edits, campaignId }) =>
        runTool("editAds", async () => editAds(brandId, await campaignFor(campaignId), edits, { ...defaultGenerationDeps, onVariant: emit })),
    }),

    reviewAds: tool({
      description: "Approve or reject ads by board position (the version each tile shows). One approved version per ad; approving replaces an earlier approval.",
      inputSchema: z.object({ positions: Positions, status: z.enum(["approved", "rejected"]), campaignId: CampaignArg }),
      execute: ({ positions, status, campaignId }) =>
        runTool("reviewAds", async () => reviewAds(brandId, await campaignFor(campaignId), positions, status, { onVariant: emit })),
    }),

    updateBrandKit: tool({
      description:
        "Change brand kit fields the user asked for in the chat (name, colors as 6-digit hex, fonts, voice, valueProp, audience). Only send the fields that change; for fonts, only the font that changes (heading or body). colors replaces the whole list, so include the colors to keep.",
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
