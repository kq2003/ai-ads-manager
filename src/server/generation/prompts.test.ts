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
