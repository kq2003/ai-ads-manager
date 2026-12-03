// The API layer (server actions and route handlers) against the local Supabase, where the layer
// itself, not only its service, decides what the browser sees.
import { afterAll, describe, expect, it, vi } from "vitest";
import { saveBrandKitAction, saveCampaignAction } from "@/app/actions";
import { GET as getBoardRoute } from "@/app/api/brands/[id]/board/route";
import { brandsRepo } from "@/server/repositories/brands";
import { productsRepo } from "@/server/repositories/products";
import { campaignsRepo } from "@/server/repositories/campaigns";
import { sessionsRepo } from "@/server/repositories/sessions";
import { secretClient } from "./supabase";

// Saving the card's result into the chat fails, as on a transient database error.
vi.mock("@/server/services/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/chat")>()),
  recordToolOutput: async () => {
    throw new Error("Database error: connection reset");
  },
}));
// Reading the board fails with a raw database error.
vi.mock("@/server/services/review", () => ({
  getBoard: async () => {
    throw new Error("Database error: permission denied for table ad_variants");
  },
}));

const db = secretClient();
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

describe("saveBrandKitAction", () => {
  it("still reports success once the brand kit is saved (PR B review #6)", async () => {
    const brand = await brandsRepo().insert({ store_url: `https://act-${crypto.randomUUID().slice(0, 8)}.example`, research_status: "needs_confirmation" });
    created.push(brand.id);
    const session = await sessionsRepo().insert({ brand_id: brand.id });
    const result = await saveBrandKitAction(brand.id, session.id, "call-1", {
      name: "Loopy Cases",
      logoAssetId: null,
      colors: ["#8FE8B3"],
      fonts: { heading: "Exo 2", body: "Roboto" },
      voice: "playful",
      valueProp: "",
      audience: "",
    });
    expect(result.ok).toBe(true);
    expect((await brandsRepo().getById(brand.id)).research_status).toBe("ready");
  });
});

describe("saveCampaignAction", () => {
  it("still reports success once the campaign is saved, so a second click can't save it twice (F5)", async () => {
    const brand = await brandsRepo().insert({ store_url: `https://act-${crypto.randomUUID().slice(0, 8)}.example`, research_status: "ready" });
    created.push(brand.id);
    await productsRepo().upsertCatalog(brand.id, [
      { source: "shopify", external_id: "p1", title: "Lace Floral", description: null, url: null, price: 42, compare_at_price: null, currency: "USD", available: true, image_urls: ["https://cdn.example/p.jpg"] },
    ]);
    const [product] = await productsRepo().listByBrand(brand.id);

    const session = await sessionsRepo().insert({ brand_id: brand.id });
    const result = await saveCampaignAction(brand.id, session.id, "tool-call-1", { name: "Holiday gifting", productIds: [product.id], goal: "", offer: "", cta: "Shop now", styleTemplate: "lifestyle", guideAssetId: null, guideStrength: null });
    expect(result.ok).toBe(true);
    expect(await campaignsRepo().listByBrand(brand.id)).toHaveLength(1);
  });
});

describe("route handlers", () => {
  it("send a generic message for an unexpected error, never the database's own text (F10)", async () => {
    const id = crypto.randomUUID();
    const response = await getBoardRoute(new Request(`http://localhost/api/brands/${id}/board?campaign=${crypto.randomUUID()}`), {
      params: Promise.resolve({ id }),
    } as never);
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.message).not.toMatch(/permission denied|Database error/);
    expect(body.error).toBe("Error");
  });
});
