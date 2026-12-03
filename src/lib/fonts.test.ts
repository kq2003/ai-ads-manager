// The font dropdown's list (Kai, 12-02): names match across spellings, and the previews load every font.
import { describe, expect, it } from "vitest";
import { FONT_LIST, previewStylesheet, sameFont } from "./fonts";

describe("fonts", () => {
  it("matches Firecrawl's 'Exo2' to the list's 'Exo 2'", () => {
    expect(sameFont("Exo2", "Exo 2")).toBe(true);
    expect(sameFont("Lato", "Lora")).toBe(false);
  });

  it("lists each font once and loads every one, plus the store's own, at 400 and 700", () => {
    expect(new Set(FONT_LIST).size).toBe(FONT_LIST.length);
    const url = previewStylesheet(["Brand Sans"]);
    expect(url).toContain("family=Brand+Sans:wght@400;700");
    for (const font of FONT_LIST) expect(url).toContain(`family=${font.replaceAll(" ", "+")}:wght@400;700`);
  });
});
