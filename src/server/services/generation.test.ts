// Test case 11 (Technical Design section 8): the stuck-row rule.
import { describe, expect, it } from "vitest";
import type { VariantRow } from "../repositories/variants";
import { enforceHeadlineLength, toVariantView } from "./generation";

const row = (status: string, minutesAgo: number, now: number): VariantRow => ({
  id: "v1",
  ad_id: "ad1",
  version: 1,
  parent_variant_id: null,
  headline: "Gift it",
  cta: "Shop now",
  text_mode: "code",
  prompt: null,
  model: null,
  scene_path: null,
  image_path: null,
  feedback: null,
  status,
  error: null,
  created_at: new Date(now - minutesAgo * 60_000).toISOString(),
  updated_at: new Date(now).toISOString(),
});

describe("stuck-row rule (11)", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const url = (p: string) => `https://storage/${p}`;

  it("generating for more than 5 minutes is reported as failed, with a Retry-able error", () => {
    expect(toVariantView(row("generating", 6, now), "c1", url, now)).toMatchObject({ status: "failed", error: "Didn't finish" });
  });

  it("generating for 4 minutes is still generating", () => {
    expect(toVariantView(row("generating", 4, now), "c1", url, now).status).toBe("generating");
  });

  it("only applies to generating rows", () => {
    expect(toVariantView(row("draft", 60, now), "c1", url, now).status).toBe("draft");
  });
});

describe("enforceHeadlineLength", () => {
  const ad = (headline: string) => ({ productId: "p1", scene: "on-surface" as const, angle: "ritual", headline, cta: "Shop now" });

  // AdCopy re-parses the shortened copy and zod drops keys it doesn't list: the scene must survive (Q2).
  it("keeps each ad's scene recipe through the headline check", async () => {
    const copy = await enforceHeadlineLength({ ads: [ad("Gift it"), { ...ad("Brew a pot"), scene: "in-hand" }, ad("Gift it"), ad("Gift it")] }, async () => []);
    expect(copy.ads.map((a) => a.scene)).toEqual(["on-surface", "in-hand", "on-surface", "on-surface"]);
  });

  it("shortens only the headlines over 6 words and keeps the rest", async () => {
    const asked: string[][] = [];
    const copy = await enforceHeadlineLength(
      { ads: [ad("Running on fumes and coffee? Dress the part."), ad("Brew a pot worth fearing"), ad("Gift it"), ad("A gift for the dead inside")] },
      async (headlines) => {
        asked.push(headlines);
        return ["Running on fumes? Dress the part."];
      },
    );
    expect(asked).toEqual([["Running on fumes and coffee? Dress the part."]]);
    expect(copy.ads.map((a) => a.headline)).toEqual(["Running on fumes? Dress the part.", "Brew a pot worth fearing", "Gift it", "A gift for the dead inside"]);
  });

  it("also shortens a headline with 6 words but over 48 characters (review finding)", async () => {
    const asked: string[][] = [];
    const copy = await enforceHeadlineLength(
      { ads: [ad("Extraordinarily giftable keepsakes for everyone special"), ad("Gift it"), ad("Gift it"), ad("Gift it")] },
      async (headlines) => {
        asked.push(headlines);
        return ["Giftable keepsakes for everyone"];
      },
    );
    expect(asked).toEqual([["Extraordinarily giftable keepsakes for everyone special"]]);
    expect(copy.ads[0].headline).toBe("Giftable keepsakes for everyone");
  });

  it("gives up after 2 tries with a retryable error", async () => {
    const long = "one two three four five six seven";
    let calls = 0;
    await expect(
      enforceHeadlineLength({ ads: [ad(long), ad("Gift it"), ad("Gift it"), ad("Gift it")] }, async () => {
        calls++;
        return [long];
      }),
    ).rejects.toMatchObject({ retryable: true });
    expect(calls).toBe(2);
  });
});
