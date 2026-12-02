// The 5-store run (Technical Design section 8): research → brand kit confirmed as researched →
// campaign with 3 in-stock products → 4 ads → one Regenerate with feedback, per store, through the
// same services the app uses. Real Shopify, Firecrawl and AI Gateway calls (costs money: about 5
// images per store). Writes a summary JSON and one side-by-side image per store for review by eye.
//
// Usage (local stack):
//   scripts/with-local-supabase.sh node --conditions=react-server --env-file=.env.local --import tsx \
//     scripts/run-stores.ts <out-dir> loopycases.com allbirds.com ...
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { BrandKitInput } from "../src/lib/brand-kit";
import { CampaignInput } from "../src/lib/campaign";
import { getBrandKit, saveBrandKit, startBrand } from "../src/server/services/brand";
import { startSession } from "../src/server/services/chat";
import { listProducts, researchStore } from "../src/server/services/research";
import { saveCampaign } from "../src/server/services/campaign";
import { defaultGenerationDeps, generateAds, regenerateVariant } from "../src/server/services/generation";
import { getBoard } from "../src/server/services/review";
import { brandsRepo } from "../src/server/repositories/brands";

const FEEDBACK = "brighter light, make the product bigger";

async function runStore(store: string, outDir: string) {
  const started = Date.now();
  const result: Record<string, unknown> = { store };
  const { brand: existing, existed } = await startBrand(store, { limitPerHour: 1000 });
  // Each run gets its own session (chat), like a user starting a new chat for the store.
  const { session } = await startSession({ brandId: existing.id });
  if (existed) {
    await brandsRepo().update(existing.id, { research_status: "researching" });
  }
  const research = await researchStore(existing.id);
  result.research = research;
  if (research.productCount === 0) {
    result.outcome = "no products: the agent would ask for 1–3 product page links";
    return result;
  }

  const kit = await getBrandKit(existing.id);
  result.brandKit = { name: kit.name, logo: kit.logos.length > 0, colors: kit.colors, fonts: kit.fonts, voice: kit.voice };
  await saveBrandKit(
    existing.id,
    BrandKitInput.parse({
      name: kit.name ?? new URL(kit.storeUrl).hostname,
      logoAssetId: kit.logoAssetId,
      colors: kit.colors.slice(0, 8),
      fonts: { heading: kit.fonts.heading, body: kit.fonts.body },
      voice: kit.voice ?? "",
      valueProp: kit.valueProp ?? "",
      audience: kit.audience ?? "",
    }),
  );

  const withPhotos = (await listProducts(existing.id, undefined, 48)).filter((p) => Array.isArray(p.image_urls) && (p.image_urls as unknown[]).length > 0);
  // Like the agent: in stock first; a store that publishes no stock (Mejuri) → pick from all.
  const inStock = withPhotos.filter((p) => p.available);
  const picked = (inStock.length ? inStock : withPhotos).slice(0, 3);
  const campaign = await saveCampaign(
    existing.id,
    session.id,
    CampaignInput.parse({ name: "5-store run", goal: "show the catalog", offer: "", cta: "Shop now", productIds: picked.map((p) => p.id), styleTemplate: "lifestyle", guideAssetId: null, guideStrength: null }),
  );
  result.products = picked.map((p) => p.title);

  const gen = await generateAds(existing.id, campaign.id, { ...defaultGenerationDeps, limits: { perHour: 1000, perDay: 1000 } });
  result.generation = gen;
  const board = await getBoard(existing.id, campaign.id);
  const first = board.ads.find((a) => a.variants[0]?.status === "draft");
  if (first) {
    result.regenerate = await regenerateVariant(existing.id, first.variants[0].id, { feedback: FEEDBACK }, { ...defaultGenerationDeps, limits: { perHour: 1000, perDay: 1000 } });
  }
  const after = await getBoard(existing.id, campaign.id);
  result.ads = after.ads.map((a) => ({ product: a.productTitle, angle: a.angle, variants: a.variants.map((v) => ({ v: v.version, status: v.status, headline: v.headline, feedback: v.feedback, error: v.error })) }));
  result.seconds = Math.round((Date.now() - started) / 1000);

  // Side by side: each ad's variants (the regenerated ad shows v1 and v2).
  const paths = after.ads.flatMap((a) => a.variants.filter((v) => v.imageUrl).map((v) => ({ url: v.imageUrl!, label: `${a.productTitle} v${v.version}` })));
  // A failed download only drops that image from the strip, not the store's paid-for results.
  const tiles = (
    await Promise.all(
      paths.map(async (p) => {
        const res = await fetch(p.url).catch(() => null);
        if (!res?.ok) return null;
        return sharp(Buffer.from(await res.arrayBuffer())).resize(360, 640).png().toBuffer().catch(() => null);
      }),
    )
  ).filter((t): t is NonNullable<typeof t> => t !== null);
  if (tiles.length) {
    await sharp({ create: { width: 370 * tiles.length - 10, height: 640, channels: 3, background: "#ffffff" } })
      .composite(tiles.map((t, i) => ({ input: t, left: i * 370, top: 0 })))
      .jpeg({ quality: 80 })
      .toFile(path.join(outDir, `${new URL(kit.storeUrl).hostname}.jpg`));
  }
  return result;
}

async function main() {
  const [outDir, ...stores] = process.argv.slice(2);
  mkdirSync(outDir, { recursive: true });
  const results = [];
  for (const store of stores) {
    console.log(`--- ${store}`);
    try {
      const r = await runStore(store, outDir);
      console.log(JSON.stringify({ store, seconds: r.seconds, generation: r.generation, regenerate: r.regenerate, outcome: r.outcome }));
      results.push(r);
    } catch (error) {
      console.error(store, error);
      results.push({ store, error: error instanceof Error ? error.message : String(error) });
    }
  }
  writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
