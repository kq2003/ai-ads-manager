import "server-only";
import satori from "satori";
import sharp from "sharp";
import { AD_HEIGHT, AD_WIDTH, TEXT_AREA } from "@/lib/safe-zones";
import type { FontFile } from "./fonts";

// The render step (Technical Design section 5): headline, CTA button and logo drawn by our code over
// the scene, in the brand's font. satori lays the text out to SVG (it draws glyphs as shapes, so
// sharp needs no fonts); sharp turns it into a PNG and composites it over the scene.

export type RenderInput = {
  headline: string;
  cta: string;
  offer: string | null;
  colors: string[];
  logoPng: Buffer | null;
  fonts: { headline: FontFile; text: FontFile };
};

/** Resizes the model's image to exactly 1080×1920, cropping from the center (the scene). */
export async function prepareScene(raw: Buffer): Promise<Buffer> {
  return sharp(raw).resize(AD_WIDTH, AD_HEIGHT, { fit: "cover", position: "centre" }).png().toBuffer();
}

/**
 * Headline size by length, so up to 6 words fit in 3 lines inside the text area (test 9), and
 * capped by the longest word: satori can't break one word, so "Unforgettable." at 112 px would
 * run past the text area into TikTok's icon column (review finding).
 */
export function headlineFontSize(headline: string): number {
  const chars = headline.trim().length;
  const bySize = chars <= 16 ? 112 : chars <= 28 ? 96 : chars <= 40 ? 84 : 72;
  return Math.max(48, Math.min(bySize, fitLongestWord(headline)));
}

/**
 * The largest font size at which the text's longest word fits the text area (satori can't break a
 * word). `emPerChar`: a bold sans averages about 0.62 em per character; all-caps codes run wider.
 */
function fitLongestWord(text: string, emPerChar = 0.62): number {
  const longestWord = Math.max(...text.trim().split(/\s+/).map((w) => w.length), 1);
  return Math.floor((TEXT_AREA.right - TEXT_AREA.left) / (longestWord * emPerChar));
}

/**
 * Offer size: 44 px, smaller when one long word, often an all-caps discount code, wouldn't fit;
 * a word too long even at 24 px is broken across lines instead.
 */
export function offerFontSize(offer: string): number {
  return Math.max(24, Math.min(44, fitLongestWord(offer, 0.75)));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The CTA button color: the first brand color that isn't near-white or near-black; else white. */
export function buttonColors(colors: string[]): { background: string; text: string } {
  const valid = colors.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c));
  const background = valid.find((c) => {
    const l = luminance(c);
    return l > 0.04 && l < 0.85;
  }) ?? "#FFFFFF";
  return { background, text: luminance(background) > 0.4 ? "#111111" : "#FFFFFF" };
}

const LOGO_HEIGHT = 84;
const BUTTON_HEIGHT = 120;
// Text and button shadows blur past their boxes; this keeps the blur out of the safe zones too (test 9).
const SHADOW_MARGIN = 40;

/** Lays out the Lifestyle template's text layer (1080×1920, transparent) as SVG. */
export async function textLayerSvg(input: RenderInput, opts: { fades?: boolean } = {}): Promise<string> {
  const fades = opts.fades ?? true;
  const button = buttonColors(input.colors);
  const width = TEXT_AREA.right - TEXT_AREA.left;
  const size = headlineFontSize(input.headline);
  const logo = input.logoPng ? `data:image/png;base64,${input.logoPng.toString("base64")}` : null;
  const logoMeta = input.logoPng ? await sharp(input.logoPng).metadata() : null;
  const logoWidth = logoMeta?.width && logoMeta.height ? Math.min(360, Math.round((LOGO_HEIGHT * logoMeta.width) / logoMeta.height)) : 0;

  return satori(
    <div style={{ width: AD_WIDTH, height: AD_HEIGHT, display: "flex", position: "relative" }}>
      {/* Legibility: soft dark fades behind the text areas. */}
      {fades ? (
        <div style={{ position: "absolute", top: 0, left: 0, width: AD_WIDTH, height: 900, backgroundImage: "linear-gradient(to bottom, rgba(0,0,0,0.55), rgba(0,0,0,0))" }} />
      ) : null}
      {fades ? (
        <div style={{ position: "absolute", bottom: 0, left: 0, width: AD_WIDTH, height: 820, backgroundImage: "linear-gradient(to top, rgba(0,0,0,0.5), rgba(0,0,0,0))" }} />
      ) : null}
      <div
        style={{
          position: "absolute",
          top: TEXT_AREA.top + SHADOW_MARGIN,
          left: TEXT_AREA.left,
          width,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 28,
        }}
      >
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- satori, not the browser
          <img src={logo} width={logoWidth} height={LOGO_HEIGHT} style={{ objectFit: "contain" }} alt="" />
        ) : null}
        <div
          data-role="headline"
          style={{
            width,
            display: "flex",
            justifyContent: "center",
            textAlign: "center",
            color: "#FFFFFF",
            fontFamily: input.fonts.headline.name,
            fontWeight: 700,
            fontSize: size,
            lineHeight: 1.08,
            letterSpacing: -1,
            textWrap: "balance",
            lineClamp: 3,
            textShadow: "0 2px 18px rgba(0,0,0,0.35)",
          }}
        >
          {input.headline}
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          // Anchored by its bottom edge, so a longer offer grows the block upward, never into the
          // bottom safe zones (review finding F3).
          bottom: AD_HEIGHT - TEXT_AREA.bottom + SHADOW_MARGIN,
          left: TEXT_AREA.left,
          width,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 20,
        }}
      >
        {input.offer ? (
          <div
            data-role="offer"
            style={{ width, display: "flex", justifyContent: "center", color: "#FFFFFF", fontFamily: input.fonts.text.name, fontWeight: 700, fontSize: offerFontSize(input.offer), lineHeight: 1.15, textAlign: "center", wordBreak: offerFontSize(input.offer) > fitLongestWord(input.offer, 0.75) ? "break-all" : "normal" }}
          >
            {input.offer}
          </div>
        ) : null}
        <div
          data-role="cta"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            height: BUTTON_HEIGHT,
            padding: "0 64px",
            borderRadius: BUTTON_HEIGHT / 2,
            background: button.background,
            color: button.text,
            fontFamily: input.fonts.text.name,
            fontWeight: 700,
            fontSize: 48,
            boxShadow: "0 8px 30px rgba(0,0,0,0.25)",
          }}
        >
          {input.cta}
        </div>
      </div>
    </div>,
    {
      width: AD_WIDTH,
      height: AD_HEIGHT,
      fonts: [
        { name: input.fonts.headline.name, data: input.fonts.headline.data, weight: input.fonts.headline.weight, style: "normal" },
        { name: input.fonts.text.name, data: input.fonts.text.data, weight: input.fonts.text.weight, style: "normal" },
      ],
    },
  );
}

/** renderVariant: the finished 1080×1920 PNG (scene + text layer). */
export async function renderVariant(scene: Buffer, input: RenderInput): Promise<Buffer> {
  const svg = await textLayerSvg(input);
  const base = await prepareScene(scene);
  return sharp(base).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}
