import { z } from "zod";

// Ads, variants and the board. Shared by the server (the ad copy schema the LLM must match) and the
// browser (useBoard and the data-variant stream parts), so no server-only imports.

export const MAX_HEADLINE_WORDS = 6;
export const MAX_HEADLINE_CHARS = 48;

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** The headline rule the copy must meet: at most 6 words and 48 characters. */
export function headlineFits(text: string): boolean {
  return wordCount(text) <= MAX_HEADLINE_WORDS && text.trim().length <= MAX_HEADLINE_CHARS;
}

/**
 * Scene recipes the ad copy picks one of per ad (ad quality Q2, Kai 12-05). Their wording is in
 * src/server/generation/playbooks.ts; only the ids are shared, for the schema and stored ads.scene.
 */
export const SCENE_IDS = ["in-hand", "flat-lay", "on-surface", "worn-close-up", "in-room"] as const;
export type SceneId = (typeof SCENE_IDS)[number];

/** A stored ads.scene as a known recipe, or null: ads made before Q2, or a recipe since removed. */
export function readScene(value: unknown): SceneId | null {
  return typeof value === "string" && (SCENE_IDS as readonly string[]).includes(value) ? (value as SceneId) : null;
}

const adDraft = z.object({
  productId: z.string().describe("The id of one of the campaign's products, exactly as given"),
  // The model sees the id list (enum), but any other value, or none, becomes no recipe instead of an
  // error: one bad id must not throw away all 4 ads (Q2 reviews #1, 2); no recipe = the generic scene line.
  scene: z.enum(SCENE_IDS).optional().catch(undefined).describe("The scene recipe for this ad's picture: one id from the scene list"),
  angle: z.string().min(3).max(80).describe("The idea behind this ad, e.g. 'a gift for her'"),
  headline: z.string().min(2).max(120).describe(`At most ${MAX_HEADLINE_WORDS} words and ${MAX_HEADLINE_CHARS} characters, no hashtags or emoji`),
  cta: z.string().min(2).max(24).describe("Button text; use the campaign's CTA unless it clearly doesn't fit"),
});

/**
 * What the copy call is asked for: the 6-word rule is in the prompt, not the schema, so one long
 * headline doesn't throw away all 4 ads. Long ones are shortened, then AdCopy checks strictly.
 */
export const AdCopyDraft = z.object({ ads: z.array(adDraft).length(4, "Exactly 4 ads") });
export type AdCopyDraft = z.infer<typeof AdCopyDraft>;

/** The checked ad copy (test 7): exactly 4 ads, every headline 6 words or fewer. */
export const AdCopy = z.object({
  ads: z
    .array(
      z.object({
        productId: z.string().describe("The id of one of the campaign's products, exactly as given"),
        // Same fallback as the draft: an unknown value becomes no recipe (the generic scene line).
        scene: z.enum(SCENE_IDS).optional().catch(undefined),
        angle: z.string().min(3).max(80).describe("The idea behind this ad, e.g. 'a gift for her'"),
        headline: z
          .string()
          .min(2)
          .max(MAX_HEADLINE_CHARS)
          .refine((h) => wordCount(h) <= MAX_HEADLINE_WORDS, `Headline must be ${MAX_HEADLINE_WORDS} words or fewer`)
          .describe(`At most ${MAX_HEADLINE_WORDS} words, no hashtags or emoji`),
        cta: z.string().min(2).max(24).describe("Button text; use the campaign's CTA unless it clearly doesn't fit"),
      }),
    )
    .length(4, "Exactly 4 ads"),
});
export type AdCopy = z.infer<typeof AdCopy>;

export const VARIANT_STATUSES = ["generating", "draft", "approved", "rejected", "failed"] as const;
export type VariantStatus = (typeof VARIANT_STATUSES)[number];

/** What the drawer's Approve / Reject can set (setVariantStatus). */
export const REVIEW_STATUSES = ["approved", "rejected", "draft"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** The drawer's text edit (editVariantText): same headline rule as the ad copy. */
export const VariantTextInput = z.object({
  headline: z
    .string()
    .trim()
    .min(2, "Add a headline")
    .max(MAX_HEADLINE_CHARS)
    .refine((h) => wordCount(h) <= MAX_HEADLINE_WORDS, `Keep the headline to ${MAX_HEADLINE_WORDS} words or fewer`),
  cta: z.string().trim().min(2, "Add the button text").max(24, "Keep the button text to 24 characters"),
});
export type VariantTextInput = z.infer<typeof VariantTextInput>;

export type VariantView = {
  id: string;
  adId: string;
  campaignId: string;
  version: number;
  parentVariantId: string | null;
  status: VariantStatus;
  headline: string;
  cta: string;
  textMode: "code" | "model";
  feedback: string | null;
  error: string | null;
  imageUrl: string | null;
  createdAt: string;
};

export type AdView = {
  id: string;
  campaignId: string;
  /** The ad's place on the board (ads.position): "Ad 2" in the UI and in the chat. */
  position: number;
  productId: string;
  productTitle: string;
  angle: string;
  headline: string;
  cta: string;
  variants: VariantView[];
};

export type BoardView = { campaignId: string; ads: AdView[] };

/** The chat stream part the generation service sends per variant change (Technical Design section 6). */
export type VariantDataPart = { type: "data-variant"; id: string; data: VariantView & { productTitle: string; angle: string; position: number } };

export const boardCache = {
  key: (brandId: string, campaignId: string) => ["board", brandId, campaignId] as const,
  options: (brandId: string, campaignId: string) =>
    ({
      queryKey: boardCache.key(brandId, campaignId),
      queryFn: async (): Promise<BoardView> => {
        const res = await fetch(`/api/brands/${brandId}/board?campaign=${campaignId}`);
        if (!res.ok) throw new Error("Couldn't load the board");
        return res.json();
      },
      staleTime: 30_000,
    }) as const,
};

/**
 * Applies one data-variant part to the cached board: replaces the variant with the same id, or adds
 * it (and its ad, if new). Pure, so the stream and tests share it.
 */
export function applyVariant(board: BoardView | undefined, part: VariantDataPart["data"]): BoardView {
  const ads = board?.ads ?? [];
  const existing = ads.find((a) => a.id === part.adId);
  const { productTitle, angle, position, ...variant } = part;
  if (!existing) {
    const ad: AdView = { id: part.adId, campaignId: part.campaignId, position, productId: "", productTitle, angle, headline: part.headline, cta: part.cta, variants: [variant] };
    // Ads finish in any order; the board stays in position order (PR E review #7).
    return { campaignId: part.campaignId, ads: [...ads, ad].sort((a, b) => a.position - b.position) };
  }
  const variants = existing.variants.some((v) => v.id === variant.id)
    ? existing.variants.map((v) => (v.id === variant.id ? variant : v))
    : [...existing.variants, variant].sort((a, b) => a.version - b.version);
  return { campaignId: part.campaignId, ads: ads.map((a) => (a.id === existing.id ? { ...a, variants } : a)) };
}
