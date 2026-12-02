// Clients for integration tests. They talk to the local Supabase that CI starts with `supabase start`;
// the workflow exports its URL and keys into these env vars.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; integration tests need a local Supabase (supabase start)`);
  return value;
}

export function secretClient(): SupabaseClient {
  return createClient(required("SUPABASE_URL"), required("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false },
  });
}

export function publishableClient(): SupabaseClient {
  return createClient(required("SUPABASE_URL"), required("SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false },
  });
}

export const TABLES = [
  "brands",
  "assets",
  "products",
  "sessions",
  "campaigns",
  "campaign_products",
  "ads",
  "ad_variants",
  "chat_messages",
] as const;

// Inserts brand → product → campaign → ad and returns their ids; each test gets its own brand.
export async function seedAd(db: SupabaseClient) {
  const tag = crypto.randomUUID().slice(0, 8);
  const brand = await db.from("brands").insert({ store_url: `https://test-${tag}.example` }).select("id").single();
  if (brand.error) throw brand.error;
  const product = await db
    .from("products")
    .insert({ brand_id: brand.data.id, source: "shopify", external_id: `p-${tag}`, title: "Lace Floral" })
    .select("id")
    .single();
  if (product.error) throw product.error;
  const session = await db.from("sessions").insert({ brand_id: brand.data.id, title: "Holiday ads" }).select("id").single();
  if (session.error) throw session.error;
  const campaign = await db
    .from("campaigns")
    .insert({ brand_id: brand.data.id, session_id: session.data.id, name: "Holiday gifting" })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const ad = await db
    .from("ads")
    .insert({
      campaign_id: campaign.data.id,
      product_id: product.data.id,
      angle: "gift for her",
      headline: "Cozy season, in your hand",
      cta: "Shop now",
    })
    .select("id")
    .single();
  if (ad.error) throw ad.error;
  return {
    brandId: brand.data.id as string,
    sessionId: session.data.id as string,
    productId: product.data.id as string,
    adId: ad.data.id as string,
  };
}
