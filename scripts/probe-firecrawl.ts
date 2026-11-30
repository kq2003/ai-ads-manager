// Probe (step 2): what does Firecrawl return for branding, homepage text, and a product page?
// Saves each raw response to scripts/out/firecrawl/ and prints the parts we'd use, plus credits spent.
// Run: node --env-file=.env.local --import tsx scripts/probe-firecrawl.ts

import Firecrawl from "@mendable/firecrawl-js";
import { mkdir, writeFile } from "node:fs/promises";

const HOMEPAGES = ["https://www.loopycases.com", "https://www.deathwishcoffee.com", "https://www.ruggable.com"];
// One product page, to compare Firecrawl's `product` format with Shopify's feed for the same item.
const PRODUCT_PAGE = "https://www.loopycases.com/products/lace-floral";
const OUT_DIR = "scripts/out/firecrawl";

const firecrawl = new Firecrawl({ apiKey: process.env.FIRECRAWL_API_KEY });

async function creditsRemaining(): Promise<number | undefined> {
  const usage = (await firecrawl.getCreditUsage()) as { remainingCredits?: number };
  return usage.remainingCredits;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const before = await creditsRemaining();

  for (const url of HOMEPAGES) {
    const name = new URL(url).hostname.replace(/^www\./, "");
    const started = Date.now();
    try {
      const doc = await firecrawl.scrape(url, { formats: ["branding", "markdown"] });
      await writeFile(`${OUT_DIR}/${name}.home.json`, JSON.stringify(doc, null, 2));
      const b = doc.branding ?? {};
      console.log(`\n== ${name} (${Math.round((Date.now() - started) / 1000)}s)`);
      console.log("brandName:", b.brandName, "| logo:", b.logo ?? b.images?.logo);
      console.log("colors:", JSON.stringify(b.colors));
      console.log("fonts:", (b.fonts ?? []).map((f) => f.family).join(", "));
      console.log("tone:", JSON.stringify(b.tone), "| personality:", JSON.stringify(b.personality));
      console.log("markdown:", `${doc.markdown?.length ?? 0} chars`);
    } catch (err) {
      console.log(`\n== ${name} FAILED:`, err instanceof Error ? err.message : err);
    }
  }

  const started = Date.now();
  try {
    const doc = await firecrawl.scrape(PRODUCT_PAGE, { formats: ["product"] });
    await writeFile(`${OUT_DIR}/lace-floral.product.json`, JSON.stringify(doc, null, 2));
    const p = doc.product;
    console.log(`\n== product page (${Math.round((Date.now() - started) / 1000)}s)`);
    console.log("title:", p?.title, "| variants:", p?.variants.length);
    console.log("first variant:", JSON.stringify(p?.variants[0])?.slice(0, 400));
  } catch (err) {
    console.log("\n== product page FAILED:", err instanceof Error ? err.message : err);
  }

  const after = await creditsRemaining();
  console.log(`\nCredits: ${before} before, ${after} after`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
