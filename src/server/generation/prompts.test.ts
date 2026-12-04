// Test case 8 (Technical Design section 8): the feedback prompt builder.
import { describe, expect, it } from "vitest";
import { feedbackPrompt, scenePrompt } from "./prompts";

describe("feedbackPrompt (8)", () => {
  const base = scenePrompt({ productTitle: "Lace Floral", angle: "a gift for her", guide: null });

  it("adds the feedback to the previous prompt without dropping the product-fidelity lines", () => {
    const next = feedbackPrompt(base, "warmer light, bigger case");
    expect(next.startsWith(base)).toBe(true);
    expect(next).toContain("warmer light, bigger case");
    expect(next).toContain("The product must stay exactly as it is in image 1");
    expect(next).toContain("keep the product exactly as in image 1");
  });

  it("stacks feedback across versions (v3 keeps v2's request)", () => {
    const v2 = feedbackPrompt(base, "warmer light");
    const v3 = feedbackPrompt(v2, "bigger case");
    expect(v3).toContain("warmer light");
    expect(v3).toContain("bigger case");
  });

  it("never asks the model for text, bands or borders", () => {
    expect(base).toContain("Do not render any text");
    expect(base).toContain("no borders");
    expect(base).not.toMatch(/14%|20%|space for a button/);
  });
});

// Ad quality Q1 (Kai 12-05): the five-store run's button covered the product, and people were cut off.
describe("scenePrompt placement and people", () => {
  const plain = scenePrompt({ productTitle: "Lace Floral", angle: "a gift for her", guide: null });
  const guided = scenePrompt({ productTitle: "Lace Floral", angle: "a gift for her", guide: "close" });

  // A quarter of 1920 centered is y≈720–1200: clear of the CTA block (starts at 1280, ≈1150 with an
  // offer); a third (640–1280) touched the button (Q1 review #1).
  it("centers the product, at most a quarter of the frame tall, not in the lower middle where the button is drawn", () => {
    for (const prompt of [plain, guided]) {
      expect(prompt).toContain("Center the product in the frame with its middle about halfway down");
      expect(prompt).toContain("no taller than about a quarter of the frame");
      expect(prompt).not.toContain("a third of the frame");
      expect(prompt).not.toContain("lower-middle");
      expect(prompt).not.toMatch(/\blarge\b/);
    }
  });

  it("never asks for an empty upper third, and never cuts people off", () => {
    for (const prompt of [plain, guided]) {
      expect(prompt).not.toContain("upper third");
      expect(prompt).toContain("keep their whole head and face fully inside the frame");
      expect(prompt).toContain("Never cut a person off at the neck");
      expect(prompt).toContain("never crop a face at the edge of the frame");
    }
  });

  it("keeps the fidelity, full-bleed and no-text lines word for word", () => {
    for (const prompt of [plain, guided]) {
      expect(prompt).toContain("The product must stay exactly as it is in image 1: same shape, colors, print, pattern placement, materials and details. Do not redesign, recolor or simplify it.");
      expect(prompt).toContain("One full-bleed photograph that fills the entire frame edge to edge: no borders, no inset picture, no blurred bands.");
      expect(prompt).toContain("Do not render any text, letters, numbers, logos, buttons or watermarks.");
      expect(prompt).not.toMatch(/14%|20%|space for a button/);
    }
  });
});
