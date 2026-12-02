// The brand kit's parsing of what research stored (self-audit findings, 12-02).
import { describe, expect, it } from "vitest";
import { BrandKitPatch, readColors, readFontName, toSixDigitHex } from "./brand-kit";
import { FONT_LIST, previewStylesheet, sameFont } from "./fonts";

describe("colors", () => {
  it("keeps #RGB and #RRGGBBAA as #RRGGBB, reads Firecrawl's { hex } objects, drops junk and duplicates", () => {
    expect(readColors(["#000", { hex: "#FF5A5FCC", role: "accent" }, "#8fe8b3", "#8FE8B3", "red", null])).toEqual(["#000000", "#FF5A5F", "#8FE8B3"]);
    expect(toSixDigitHex("abc")).toBe("#AABBCC");
    expect(toSixDigitHex("#12345")).toBeNull();
  });
});

describe("fonts", () => {
  it("reads the first family of a CSS font stack", () => {
    expect(readFontName('"Helvetica Neue", Helvetica, Arial, sans-serif')).toBe("Helvetica Neue");
    expect(readFontName("Exo2")).toBe("Exo2");
    expect(readFontName(42)).toBeNull();
  });

  it("lets the agent change one font at a time", () => {
    expect(BrandKitPatch.parse({ fonts: { heading: "Futura" } })).toEqual({ fonts: { heading: "Futura" } });
  });

  it("matches Firecrawl's 'Exo2' to the list's 'Exo 2', and loads every listed font for the previews", () => {
    expect(sameFont("Exo2", "Exo 2")).toBe(true);
    expect(FONT_LIST).toHaveLength(34);
    const url = previewStylesheet(["Exo 2"]);
    expect(url).toContain("family=Exo+2:wght@400;700");
    expect(url).toContain("family=Playfair+Display:wght@400;700");
  });
});
