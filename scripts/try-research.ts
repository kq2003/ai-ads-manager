// Researches real stores end to end (Shopify feed or product pages, Firecrawl, the LLM) and saves the
// results. Run against the local Supabase so the cloud project stays clean:
//   scripts/with-local-supabase.sh node --conditions=react-server --env-file=.env.local --import tsx scripts/try-research.ts loopycases.com ruggable.com
// Env vars already set (the local Supabase URL and keys) win over .env.local.
import { startBrand } from "../src/server/services/brand";
import { researchStore } from "../src/server/services/research";
import { brandsRepo } from "../src/server/repositories/brands";

async function main() {
  const stores = process.argv.slice(2);
  if (stores.length === 0) throw new Error("usage: try-research.ts <store> [store...]");
  console.log(`Supabase: ${process.env.SUPABASE_URL}`);
  for (const store of stores) {
    const started = Date.now();
    try {
      const { brand, existed } = await startBrand(store);
      const summary = await researchStore(brand.id);
      const saved = await brandsRepo().getById(brand.id);
      console.log(`\n== ${store} (${Math.round((Date.now() - started) / 1000)} s, ${existed ? "existing" : "new"} brand)`);
      console.log(summary);
      console.log({ name: saved.name, voice: saved.voice, value_prop: saved.value_prop, audience: saved.audience, colors: saved.colors, fonts: saved.fonts });
    } catch (error) {
      console.log(`\n== ${store} FAILED:`, error instanceof Error ? `${error.name}: ${error.message}` : error);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
