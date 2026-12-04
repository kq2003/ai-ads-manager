// Test case 7 (ad copy schema) and the board's stream update.
import { describe, expect, it } from "vitest";
import { AdCopy, AdCopyDraft, applyVariant, readScene, type BoardView, type VariantDataPart } from "./ads";

const ad = (headline: string) => ({ productId: "p1", angle: "a gift for her", headline, cta: "Shop now" });

describe("AdCopy schema (7)", () => {
  it("accepts exactly 4 ads with headlines of 6 words or fewer", () => {
    expect(AdCopy.safeParse({ ads: [ad("Cozy season, in your hand"), ad("Gift it"), ad("Made to be seen"), ad("Your new favorite case")] }).success).toBe(true);
  });

  it("rejects a headline over 6 words", () => {
    const result = AdCopy.safeParse({ ads: [ad("This headline has far too many words in it"), ad("Gift it"), ad("Gift it"), ad("Gift it")] });
    expect(result.success).toBe(false);
  });

  it("rejects 3 or 5 ads", () => {
    expect(AdCopy.safeParse({ ads: [ad("a b"), ad("a b"), ad("a b")] }).success).toBe(false);
    expect(AdCopy.safeParse({ ads: [ad("a b"), ad("a b"), ad("a b"), ad("a b"), ad("a b")] }).success).toBe(false);
  });
});

const part = (overrides: Partial<VariantDataPart["data"]>): VariantDataPart["data"] => ({
  id: "v1",
  adId: "ad1",
  campaignId: "c1",
  version: 1,
  parentVariantId: null,
  status: "generating",
  headline: "Gift it",
  cta: "Shop now",
  textMode: "code",
  feedback: null,
  error: null,
  imageUrl: null,
  createdAt: "2026-12-01T00:00:00Z",
  productTitle: "Lace Floral",
  angle: "a gift for her",
  position: 1,
  ...overrides,
});

describe("applyVariant (data-variant parts into the board cache)", () => {
  it("adds a new ad, then updates its variant in place by id (generating → draft)", () => {
    let board: BoardView | undefined = undefined;
    board = applyVariant(board, part({}));
    expect(board.ads).toHaveLength(1);
    board = applyVariant(board, part({ status: "draft", imageUrl: "https://x/ad.png" }));
    expect(board.ads).toHaveLength(1);
    expect(board.ads[0].variants).toEqual([expect.objectContaining({ id: "v1", status: "draft", imageUrl: "https://x/ad.png" })]);
  });

  it("keeps streamed ads in position order when a later ad arrives first (PR E review #7)", () => {
    let board = applyVariant(undefined, part({ id: "v3", adId: "ad3", position: 3 }));
    board = applyVariant(board, part({ id: "v2", adId: "ad2", position: 2 }));
    expect(board.ads.map((a) => a.position)).toEqual([2, 3]);
  });

  it("adds v2 next to v1 in version order", () => {
    let board = applyVariant(undefined, part({ status: "draft" }));
    board = applyVariant(board, part({ id: "v2", version: 2, parentVariantId: "v1" }));
    expect(board.ads[0].variants.map((v) => v.id)).toEqual(["v1", "v2"]);
  });
});

describe("scene recipes in the ad copy schema (ad quality Q2)", () => {
  const draft = (scene: unknown) => ({ ads: [0, 1, 2, 3].map(() => ({ ...ad("Gift it"), scene })) });

  // One unknown or missing id must not throw away all 4 ads: readScene narrows it later (Q2 review #1).
  it("the draft the model returns is accepted with an unknown or missing recipe", () => {
    expect(AdCopyDraft.safeParse(draft("in-hand")).success).toBe(true);
    expect(AdCopyDraft.safeParse(draft("beach-party")).success).toBe(true);
    expect(AdCopyDraft.safeParse({ ads: [0, 1, 2, 3].map(() => ad("Gift it")) }).success).toBe(true);
    expect(AdCopy.safeParse(draft("beach-party")).success).toBe(true);
  });

  // A long phrase or a near-miss in place of an id must not fail the batch either (Q2 review 2 #1).
  it("a long phrase or a near-miss id becomes no recipe, not an error", () => {
    const long = AdCopyDraft.safeParse(draft("product held in hand at a cozy cafe table by the window"));
    expect(long.success).toBe(true);
    expect(long.data?.ads[0].scene).toBeUndefined();
    expect(AdCopy.parse(draft("Flat-lay")).ads[0].scene).toBeUndefined();
    expect(AdCopy.parse(draft("flat-lay")).ads[0].scene).toBe("flat-lay");
  });

  it("the checked copy keeps the recipe, and still accepts copy without one", () => {
    expect(AdCopy.parse(draft("flat-lay")).ads[0].scene).toBe("flat-lay");
    expect(AdCopy.safeParse({ ads: [0, 1, 2, 3].map(() => ad("Gift it")) }).success).toBe(true);
  });

  it("readScene keeps known ids only", () => {
    expect(readScene("worn-close-up")).toBe("worn-close-up");
    expect(readScene("beach-party")).toBeNull();
    expect(readScene(null)).toBeNull();
    expect(readScene(undefined)).toBeNull();
  });
});
