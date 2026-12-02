// Test case 9 (Technical Design section 8): render layout. Plus the font and color helpers.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { AD_HEIGHT, AD_WIDTH, SAFE_ZONES, TEXT_AREA } from "@/lib/safe-zones";
import { buttonColors, headlineFontSize, renderVariant, textLayerSvg, type RenderInput } from "./render";
import { googleFamilyCandidates, isVariableFont, loadBrandFonts } from "./fonts";

const fontsDir = path.join(process.cwd(), "src/server/render/fonts");
const bold = readFileSync(path.join(fontsDir, "Inter-Bold.woff"));
const input = (overrides: Partial<RenderInput> = {}): RenderInput => ({
  headline: "Cozy season, right in your hand",
  cta: "Shop now",
  offer: null,
  colors: ["#8FE8B3", "#FFFFFF", "#000000"],
  logoPng: null,
  fonts: { headline: { name: "Inter", data: bold, weight: 700 }, text: { name: "Inter", data: bold, weight: 700 } },
  ...overrides,
});

/** Bounding box of every non-transparent pixel in the text layer drawn without its fades. */
async function paintedBox(svg: string, { fromY = 0 } = {}) {
  const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let top = info.height, bottom = 0, left = info.width, right = 0;
  for (let y = fromY; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 0) {
        top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x);
      }
    }
  }
  return { top, bottom, left, right, width: info.width, height: info.height };
}

describe("render layout (9)", () => {
  it("keeps a long 6-word headline, the offer and the CTA inside the text area, out of both platforms' safe zones", async () => {
    const svg = await textLayerSvg(
      input({ headline: "Extraordinarily giftable cases for everyone special", cta: "Shop the drop", offer: "20% off with code GIFT20" }),
      { fades: false },
    );
    const box = await paintedBox(svg);
    expect(box.width).toBe(AD_WIDTH);
    expect(box.height).toBe(AD_HEIGHT);
    expect(box.top).toBeGreaterThanOrEqual(SAFE_ZONES.instagram.top);
    expect(box.top).toBeGreaterThanOrEqual(SAFE_ZONES.tiktok.top);
    expect(box.bottom).toBeLessThanOrEqual(AD_HEIGHT - SAFE_ZONES.tiktok.bottom);
    expect(box.bottom).toBeLessThanOrEqual(AD_HEIGHT - SAFE_ZONES.instagram.bottom);
    expect(box.left).toBeGreaterThanOrEqual(TEXT_AREA.left - 40); // text shadow blur may spill slightly
    expect(box.right).toBeLessThanOrEqual(AD_WIDTH - SAFE_ZONES.tiktok.right);
  });

  it("draws a 120-character offer in full, with the CTA, above the bottom safe zones (review finding F3)", async () => {
    const offer = "Buy 2 get 1 free on every summer style this week only, plus free shipping and free returns on all orders over $50";
    expect(offer.length).toBeLessThanOrEqual(120);
    const svg = await textLayerSvg(input({ headline: "Gift it", offer }), { fades: false });
    const box = await paintedBox(svg);
    expect(box.bottom).toBeLessThanOrEqual(AD_HEIGHT - SAFE_ZONES.tiktok.bottom);
    expect(box.bottom).toBeLessThanOrEqual(AD_HEIGHT - SAFE_ZONES.instagram.bottom);
    // The offer + CTA block (below the one-line headline) is tall enough for 4 lines of offer,
    // so nothing was cut off: button 120 + gap 20 + 4 × 44 px × 1.15.
    const bottomBlock = await paintedBox(svg, { fromY: 900 });
    expect(box.bottom - bottomBlock.top).toBeGreaterThanOrEqual(120 + 20 + 3.5 * 44 * 1.15);
  });

  it("keeps an offer with one long discount code inside the text area", async () => {
    for (const offer of ["Use code SUMMERSALE2026FREESHIPPINGFORALL at checkout", "Use code WINTERMEGASALE2026FREESHIPPINGONALLORDERSWORLDWIDE"]) {
      const box = await paintedBox(await textLayerSvg(input({ offer }), { fades: false }), { fromY: 900 });
      expect(box.right).toBeLessThanOrEqual(AD_WIDTH - SAFE_ZONES.tiktok.right);
    }
  });

  it("produces exactly 1080×1920 from a scene of another size", async () => {
    const scene = await sharp({ create: { width: 768, height: 1376, channels: 3, background: "#d9c6b0" } }).png().toBuffer();
    const png = await renderVariant(scene, input());
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1080, 1920, "png"]);
  });

  it("keeps one long word inside the text area (review finding)", async () => {
    const svg = await textLayerSvg(input({ headline: "Unforgettable." }), { fades: false });
    const box = await paintedBox(svg);
    expect(box.right).toBeLessThanOrEqual(AD_WIDTH - SAFE_ZONES.tiktok.right);
    expect(box.left).toBeGreaterThanOrEqual(TEXT_AREA.left - 40);
  });

  it("shrinks the headline as it gets longer", () => {
    expect(headlineFontSize("Gift it")).toBeGreaterThan(headlineFontSize("Extraordinarily giftable cases for everyone special"));
  });
});

describe("render helpers", () => {
  it("picks a brand color for the button and a readable text color on it", () => {
    expect(buttonColors(["#FFFFFF", "#8FE8B3"])).toEqual({ background: "#8FE8B3", text: "#111111" });
    expect(buttonColors(["#1B3A6B"])).toEqual({ background: "#1B3A6B", text: "#FFFFFF" });
    expect(buttonColors(["#FFFFFF", "#000000"]).background).toBe("#FFFFFF");
  });

  it("tries Firecrawl's font name as given and with Google's spacing", () => {
    expect(googleFamilyCandidates("Exo2")).toEqual(["Exo2", "Exo 2"]);
    expect(googleFamilyCandidates("PlayfairDisplay")).toContain("Playfair Display");
    expect(googleFamilyCandidates("Roboto")).toEqual(["Roboto"]);
  });

  it("uses an uploaded headline font that renders, and falls back when it can't (review finding F6)", async () => {
    const none = { heading: null, body: null };
    expect((await loadBrandFonts(none, bold)).headline.name).toBe("BrandHeading");
    const broken = Buffer.concat([Buffer.from("wOFF"), Buffer.alloc(200)]);
    expect((await loadBrandFonts(none, broken)).headline.name).toBe("Inter");
  });

  it("detects variable fonts by their fvar table", () => {
    const table = (tag: string) => Buffer.concat([Buffer.from(tag, "latin1"), Buffer.alloc(12)]);
    const font = (tags: string[]) => {
      const header = Buffer.alloc(12);
      header.writeUInt32BE(0x00010000, 0);
      header.writeUInt16BE(tags.length, 4);
      return Buffer.concat([header, ...tags.map(table)]);
    };
    expect(isVariableFont(font(["cmap", "fvar", "glyf"]))).toBe(true);
    expect(isVariableFont(font(["cmap", "glyf"]))).toBe(false);
  });
});
