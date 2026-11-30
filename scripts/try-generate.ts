// Image probe (step 2): can an image model turn a real product photo into a 9:16 ad?
// Compares two image models, two ways of getting the headline + CTA into the image:
//   "model-text": the image model draws the text itself
//   "code-text":  the image model leaves room, and sharp draws the text on top
// and, for one product, an optional guide image at three strengths (loose, balanced, close).
// Run: node --env-file=.env.local --import tsx scripts/try-generate.ts [storeUrl]
// Output: scripts/out/ (git-ignored), including contact-sheet.png with every result side by side.

import { generateText } from "ai";
import sharp, { type OverlayOptions } from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

const STORE_URL = process.argv[2] ?? "https://www.loopycases.com";
const MODELS = ["google/gemini-3-pro-image", "google/gemini-3.1-flash-image"];
const PRODUCT_COUNT = 3;
// A Loopy lifestyle photo of a different product, used as the guide image for the first product.
const GUIDE_IMAGE_URL = "https://cdn.shopify.com/s/files/1/0199/7596/files/hero-images-stealth-black-4.jpg?v=1742320383";
const GUIDE_STRENGTHS = ["loose", "balanced", "close"] as const;
const OUT_DIR = "scripts/out";
const AD_WIDTH = 1080;
const AD_HEIGHT = 1920;
const CTA = "Shop now";

type TextMode = "model-text" | "code-text";
type GuideStrength = (typeof GUIDE_STRENGTHS)[number];

type ShopifyProduct = {
  title: string;
  handle: string;
  images: { src: string }[];
};

type Job = {
  product: ShopifyProduct;
  photo: Buffer;
  model: string;
  textMode: TextMode;
  guide?: { image: Buffer; strength: GuideStrength };
};

type Result = {
  product: string;
  model: string;
  textMode: TextMode;
  guide: GuideStrength | "none";
  file?: string;
  rawSize?: string;
  seconds?: number;
  error?: string;
};

async function fetchProducts(storeUrl: string): Promise<ShopifyProduct[]> {
  const res = await fetch(new URL("/products.json?limit=50", storeUrl));
  if (!res.ok) throw new Error(`products.json returned HTTP ${res.status}`);
  const { products } = (await res.json()) as { products: ShopifyProduct[] };
  return products.filter((p) => p.images.length > 0).slice(0, PRODUCT_COUNT);
}

// Photos are resized to at most 1024px: the model doesn't need more, and smaller input costs less.
async function downloadImage(src: string): Promise<Buffer> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`image returned HTTP ${res.status}`);
  const original = Buffer.from(await res.arrayBuffer());
  return sharp(original).resize(1024, 1024, { fit: "inside" }).png().toBuffer();
}

function headlineFor(product: ShopifyProduct): string {
  return `Meet ${product.title}`;
}

const GUIDE_WORDING: Record<GuideStrength, string> = {
  loose: "Image 2 is a mood reference only: borrow its lighting and color mood, nothing else.",
  balanced: "Image 2 is a style reference: follow its lighting, mood and overall composition, but you may change the setting.",
  close: "Image 2 is a layout reference: closely match its composition, camera angle, framing and setting, replacing its phone case with the case from image 1.",
};

function promptFor(job: Job): string {
  const lines = [
    "Create a full-screen vertical 9:16 mobile ad (like an Instagram Story) for the phone case in image 1.",
    "The case must stay exactly as it is in image 1: same print, colors, pattern placement, strap and shape. Do not redesign it.",
  ];
  if (job.guide) {
    lines.push(GUIDE_WORDING[job.guide.strength]);
  } else {
    lines.push(
      "Scene: a hand holding the phone in the case, in a cozy room with soft warm holiday lights in the background, shallow depth of field, natural light, photographic.",
    );
  }
  lines.push("Keep the top 14% and bottom 20% of the image free of important content; the app's own buttons cover those areas.");
  if (job.textMode === "model-text") {
    lines.push(
      `In the upper third, render the headline "${headlineFor(job.product)}" in a bold, clean sans-serif, spelled exactly like that.`,
      `In the lower third, render a rounded button with the text "${CTA}", spelled exactly like that.`,
      "No other text, logos or watermarks.",
    );
  } else {
    lines.push(
      "Leave the upper third calm and uncluttered (for a headline added later) and some calm space in the lower third (for a button added later).",
      "Do not render any text, letters, logos or watermarks.",
    );
  }
  return lines.join("\n");
}

// "code-text": draw headline + CTA with sharp, from an SVG. Positions stay inside the safe zones.
function textOverlaySvg(headline: string): Buffer {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return Buffer.from(`
<svg width="${AD_WIDTH}" height="${AD_HEIGHT}" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#000" stop-opacity="0.45"/><stop offset="1" stop-color="#000" stop-opacity="0"/>
  </linearGradient></defs>
  <rect x="0" y="0" width="${AD_WIDTH}" height="760" fill="url(#fade)"/>
  <text x="540" y="400" text-anchor="middle" font-family="Ubuntu Sans, DejaVu Sans, sans-serif"
        font-size="84" font-weight="700" fill="#fff">${esc(headline)}</text>
  <rect x="340" y="1420" width="400" height="110" rx="55" fill="#fff"/>
  <text x="540" y="1492" text-anchor="middle" font-family="Ubuntu Sans, DejaVu Sans, sans-serif"
        font-size="44" font-weight="700" fill="#1b1b1b">${esc(CTA)}</text>
</svg>`);
}

async function generateOne(job: Job): Promise<Result> {
  const result: Result = {
    product: job.product.title,
    model: job.model,
    textMode: job.textMode,
    guide: job.guide?.strength ?? "none",
  };
  const started = Date.now();
  try {
    const images = [job.photo, ...(job.guide ? [job.guide.image] : [])];
    const response = await generateText({
      model: job.model,
      messages: [
        {
          role: "user",
          content: [
            ...images.map((data) => ({ type: "file" as const, data, mediaType: "image/png" })),
            { type: "text", text: promptFor(job) },
          ],
        },
      ],
      providerOptions: { google: { imageConfig: { aspectRatio: "9:16" } } },
    });
    const image = response.files.find((f) => f.mediaType.startsWith("image/"));
    if (!image) throw new Error("model returned no image");

    const raw = sharp(Buffer.from(image.uint8Array));
    const meta = await raw.metadata();
    result.rawSize = `${meta.width}x${meta.height}`;

    let ad = await raw.resize(AD_WIDTH, AD_HEIGHT, { fit: "cover" }).png().toBuffer();
    if (job.textMode === "code-text") {
      ad = await sharp(ad).composite([{ input: textOverlaySvg(headlineFor(job.product)) }]).png().toBuffer();
    }

    const name = `${job.product.handle}__${job.model.split("/")[1]}__${job.textMode}__guide-${result.guide}.png`;
    await writeFile(`${OUT_DIR}/${name}`, ad);
    result.file = name;
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  result.seconds = Math.round((Date.now() - started) / 1000);
  return result;
}

// One PNG: each row starts with its input image, followed by the ads made from it.
async function contactSheet(rows: { input: Buffer; files: (string | undefined)[] }[]) {
  const thumbW = 270;
  const thumbH = 480;
  const gap = 12;
  const columns = 1 + Math.max(...rows.map((r) => r.files.length));
  const tiles: OverlayOptions[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    const top = gap + rowIndex * (thumbH + gap);
    const input = await sharp(row.input).resize(thumbW, thumbH, { fit: "contain", background: "#ffffff" }).toBuffer();
    tiles.push({ input, left: gap, top });
    for (const [col, file] of row.files.entries()) {
      if (!file) continue;
      const thumb = await sharp(`${OUT_DIR}/${file}`).resize(thumbW, thumbH).toBuffer();
      tiles.push({ input: thumb, left: gap + (col + 1) * (thumbW + gap), top });
    }
  }
  await sharp({
    create: { width: gap + columns * (thumbW + gap), height: gap + rows.length * (thumbH + gap), channels: 3, background: "#202020" },
  })
    .composite(tiles)
    .png()
    .toFile(`${OUT_DIR}/contact-sheet.png`);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const products = await fetchProducts(STORE_URL);
  console.log(`Products: ${products.map((p) => p.title).join(", ")}`);
  const photos = await Promise.all(products.map((p) => downloadImage(p.images[0].src)));
  const guideImage = await downloadImage(GUIDE_IMAGE_URL);

  const unguided: Job[] = products.flatMap((product, i) =>
    MODELS.flatMap((model) =>
      (["model-text", "code-text"] as const).map((textMode) => ({ product, photo: photos[i], model, textMode })),
    ),
  );
  const guided: Job[] = GUIDE_STRENGTHS.map((strength) => ({
    product: products[0],
    photo: photos[0],
    model: MODELS[0],
    textMode: "code-text",
    guide: { image: guideImage, strength },
  }));

  const results = await Promise.all([...unguided, ...guided].map(generateOne));
  console.table(results.map(({ product, model, textMode, guide, rawSize, seconds, error }) => ({
    product, model: model.split("/")[1], textMode, guide, rawSize, seconds, error: error?.slice(0, 80),
  })));
  await writeFile(`${OUT_DIR}/results.json`, JSON.stringify(results, null, 2));

  const fileFor = (product: string, model: string, textMode: TextMode, guide: Result["guide"]) =>
    results.find((r) => r.product === product && r.model === model && r.textMode === textMode && r.guide === guide)?.file;
  const rows = products.map((p, i) => ({
    input: photos[i],
    files: MODELS.flatMap((m) => (["model-text", "code-text"] as const).map((t) => fileFor(p.title, m, t, "none"))),
  }));
  rows.push({ input: guideImage, files: GUIDE_STRENGTHS.map((s) => fileFor(products[0].title, MODELS[0], "code-text", s)) });
  await contactSheet(rows);
  console.log(`Contact sheet: ${OUT_DIR}/contact-sheet.png`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
