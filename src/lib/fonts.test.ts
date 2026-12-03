// The font dropdown's list (Kai, 12-02): names match across spellings, and the previews load every font.
import { describe, expect, it } from "vitest";
import { FONT_LIST, previewStylesheets, sameFont } from "./fonts";

describe("fonts", () => {
  it("matches Firecrawl's 'Exo2' to the list's 'Exo 2'", () => {
    expect(sameFont("Exo2", "Exo 2")).toBe(true);
    expect(sameFont("Lato", "Lora")).toBe(false);
  });

  it("lists each font once and loads every one at 400 and 700", () => {
    expect(new Set(FONT_LIST).size).toBe(FONT_LIST.length);
    const [list] = previewStylesheets();
    for (const font of FONT_LIST) expect(list).toContain(`family=${font.replaceAll(" ", "+")}:wght@400;700`);
  });

  it("loads a store font outside the list on its own, so an unknown family can't break the list (PR I review #1)", () => {
    const sheets = previewStylesheets(["Helvetica Neue", "Exo2"]);
    expect(sheets).toHaveLength(2);
    expect(sheets[0]).not.toContain("Helvetica");
    expect(sheets[1]).toBe("https://fonts.googleapis.com/css2?family=Helvetica+Neue:wght@400;700&display=swap");
  });
});
