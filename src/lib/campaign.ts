import { z } from "zod";
import { queryOptions } from "@tanstack/react-query";

// Campaigns and the product picker (Product & UX Design, step 4). Shared by the server (zod at the
// API layer) and the browser (useProducts, useCampaigns), so no server-only imports.

/** Style templates. The MVP ships one (Lifestyle); image test T7 adds more after the MVP. */
export const STYLE_TEMPLATES = [{ id: "lifestyle", label: "Lifestyle", hint: "Your product in a real-life scene" }] as const;
export type StyleTemplateId = (typeof STYLE_TEMPLATES)[number]["id"];

export const GUIDE_STRENGTHS = ["loose", "balanced", "close"] as const;
export type GuideStrength = (typeof GUIDE_STRENGTHS)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable();

/** What "Generate 4 ads" saves (saveCampaign). Offers are typed by the user, never invented. */
export const CampaignInput = z.object({
  name: z.string().trim().min(1, "Name the campaign").max(80),
  goal: optionalText(160),
  offer: optionalText(120),
  cta: z.string().trim().min(1, "Add a call to action").max(24, "Keep the CTA to 24 characters"),
  productIds: z.array(z.string().uuid()).min(1, "Pick at least 1 product").max(6, "Pick at most 6 products"),
  styleTemplate: z.enum(STYLE_TEMPLATES.map((t) => t.id) as [StyleTemplateId, ...StyleTemplateId[]]),
  guideAssetId: z.string().uuid().nullable(),
  guideStrength: z.enum(GUIDE_STRENGTHS).nullable(),
});
export type CampaignInput = z.input<typeof CampaignInput>;
export type CampaignValues = z.output<typeof CampaignInput>;

export type ProductView = {
  id: string;
  title: string;
  price: number | null;
  /** A real sale: compare_at_price above price. */
  onSale: boolean;
  compareAtPrice: number | null;
  available: boolean;
  imageUrl: string | null;
  url: string | null;
  /** The store's currency (ISO code) when it publishes one; prices show without a symbol otherwise. */
  currency: string | null;
};

/** "$42.99", "CA$42.99", or "42.99" when the store's currency isn't known. */
export function formatPrice(price: number | null, currency: string | null): string {
  if (price === null) return "";
  if (!currency) return price.toFixed(2);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(price);
  } catch {
    return price.toFixed(2);
  }
}

export type CampaignView = {
  id: string;
  sessionId: string;
  name: string;
  goal: string | null;
  offer: string | null;
  cta: string;
  styleTemplate: string;
  guideStrength: GuideStrength | null;
  hasGuideImage: boolean;
  productIds: string[];
  createdAt: string;
};

export const productsCache = {
  key: (brandId: string, query: { q?: string; ids?: string[] }) => ["products", brandId, query.q ?? "", (query.ids ?? []).join(",")] as const,
  options: (brandId: string, query: { q?: string; ids?: string[] }) =>
    queryOptions({
      queryKey: productsCache.key(brandId, query),
      queryFn: async (): Promise<ProductView[]> => {
        const params = new URLSearchParams();
        if (query.q) params.set("q", query.q);
        if (query.ids?.length) params.set("ids", query.ids.join(","));
        const res = await fetch(`/api/brands/${brandId}/products?${params}`);
        if (!res.ok) throw new Error("Couldn't load products");
        return res.json();
      },
      staleTime: 60_000,
    }),
};

export const campaignsCache = {
  key: (sessionId: string) => ["campaigns", sessionId] as const,
  options: (sessionId: string) =>
    queryOptions({
      queryKey: campaignsCache.key(sessionId),
      queryFn: async (): Promise<CampaignView[]> => {
        const res = await fetch(`/api/sessions/${sessionId}/campaigns`);
        if (!res.ok) throw new Error("Couldn't load campaigns");
        return res.json();
      },
      staleTime: 30_000,
    }),
};
