// Probe (step 2): what does Shopify's public /products.json return, store by store?
// Saves page 1 raw per store and prints a summary: HTTP status, catalog size, fields, image sizes.
// Run: node --import tsx scripts/probe-shopify.ts

import { mkdir, readFile, writeFile } from "node:fs/promises";

const STORES = [
  "https://www.loopycases.com",
  "https://www.allbirds.com",
  "https://www.deathwishcoffee.com",
  "https://www.mejuri.com",
  "https://www.ridgewallet.com",
  "https://www.brooklinen.com",
  "https://www.gymshark.com",
  "https://www.ruggable.com",
];
const PAGE_SIZE = 250; // Shopify's maximum per page
const MAX_PAGES = 10;
const OUT_DIR = "scripts/out/shopify";

type Product = {
  title: string;
  product_type: string;
  tags: string[] | string;
  images: { src: string; width: number; height: number }[];
  variants: { price: string; available?: boolean }[];
  [key: string]: unknown;
};

async function getPage(store: string, page: number) {
  const res = await fetch(`${store}/products.json?limit=${PAGE_SIZE}&page=${page}`, {
    headers: { "User-Agent": "Mozilla/5.0" },
    redirect: "follow",
  });
  const contentType = res.headers.get("content-type") ?? "";
  if (!res.ok || !contentType.includes("json")) return { status: res.status, contentType, products: null };
  const body = (await res.json()) as { products: Product[] };
  return { status: res.status, contentType, products: body.products };
}

async function probe(store: string) {
  const name = new URL(store).hostname.replace(/^www\./, "");
  const started = Date.now();
  const first = await getPage(store, 1);
  if (!first.products) {
    return { store: name, status: first.status, contentType: first.contentType.split(";")[0], products: "-" };
  }
  await writeFile(`${OUT_DIR}/${name}.page1.json`, JSON.stringify(first.products, null, 2));

  let all = first.products;
  let pages = 1;
  while (pages < MAX_PAGES && all.length === pages * PAGE_SIZE) {
    const next = await getPage(store, pages + 1);
    if (!next.products?.length) break;
    all = all.concat(next.products);
    pages++;
  }

  const imageCounts = all.map((p) => p.images.length);
  const firstImages = all.map((p) => p.images[0]).filter(Boolean);
  const types = new Set(all.map((p) => p.product_type).filter(Boolean));
  return {
    store: name,
    status: first.status,
    products: all.length + (pages === MAX_PAGES ? "+" : ""),
    pages,
    noImage: imageCounts.filter((n) => n === 0).length,
    imagesPerProduct: `${Math.min(...imageCounts)}–${Math.max(...imageCounts)}`,
    firstImageSize: firstImages.length ? `${firstImages[0].width}x${firstImages[0].height}` : "-",
    productTypes: types.size,
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const rows = [];
  for (const store of STORES) rows.push(await probe(store)); // one store at a time, to be polite
  console.table(rows);

  // Field names, from the first store that answered.
  const sample = rows.find((r) => r.products !== "-");
  if (sample) {
    const products = JSON.parse(await readFile(`${OUT_DIR}/${sample.store}.page1.json`, "utf8")) as Product[];
    const p = products[0];
    console.log(`\nFields on a product (${sample.store}):`, Object.keys(p).join(", "));
    console.log("Fields on an image:", Object.keys(p.images[0] ?? {}).join(", "));
    console.log("Fields on a variant:", Object.keys(p.variants[0] ?? {}).join(", "));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
