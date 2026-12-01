import { checkFeeds } from "@/server/services/research";

// Preview-only diagnostic: does each store serve its Shopify feed to Vercel's servers?
// Returns 404 in production; previews are behind Vercel's deployment protection.
// Call with: vercel curl "/api/diagnostics/feeds?stores=loopycases.com,allbirds.com" --deployment <preview url>
const DEFAULT_STORES = ["loopycases.com", "allbirds.com", "deathwishcoffee.com", "mejuri.com", "ridgewallet.com", "ruggable.com"];

export async function GET(request: Request) {
  if (process.env.VERCEL_ENV === "production") return new Response("Not found", { status: 404 });
  const param = new URL(request.url).searchParams.get("stores");
  const stores = param ? param.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_STORES;
  return Response.json({ region: process.env.VERCEL_REGION ?? "local", results: await checkFeeds(stores) });
}
