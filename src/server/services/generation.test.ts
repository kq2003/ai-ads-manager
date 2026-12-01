// Test case 11 (Technical Design section 8): the stuck-row rule.
import { describe, expect, it } from "vitest";
import type { VariantRow } from "../repositories/variants";
import { toVariantView } from "./generation";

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
