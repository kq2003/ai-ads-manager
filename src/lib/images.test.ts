// Test case 6 (Technical Design section 8): Ruggable's logo arrives as an inline SVG data URL (probe T4).
import { describe, expect, it } from "vitest";
import ruggable from "../../tests/fixtures/firecrawl-ruggable-home.json";
import loopy from "../../tests/fixtures/firecrawl-loopycases-home.json";
import { decodeDataUrl, isSvgDataUrl } from "./images";

describe("logo handling (6)", () => {
  it("recognizes Ruggable's inline SVG logo and decodes it", () => {
    const logo = ruggable.branding.logo as string;
    expect(isSvgDataUrl(logo)).toBe(true);
    const { bytes, mediaType } = decodeDataUrl(logo);
    expect(mediaType).toBe("image/svg+xml");
    expect(bytes.toString("utf8")).toMatch(/^<svg/);
  });

  it("leaves Loopy's PNG logo URL alone", () => {
    expect(isSvgDataUrl(loopy.branding.logo as string)).toBe(false);
  });

  it("decodes base64 data URLs", () => {
    const { bytes, mediaType } = decodeDataUrl("data:image/png;base64,iVBORw0KGgo=");
    expect(mediaType).toBe("image/png");
    expect(bytes.subarray(1, 4).toString("ascii")).toBe("PNG");
  });
});
