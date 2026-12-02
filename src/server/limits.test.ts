// Test case 12 (Technical Design section 8): the per-hour generation limit, plus the daily cap.
import { describe, expect, it } from "vitest";
import { generationLimitMessage } from "./limits";

const limits = { perHour: 40, perDay: 150 };

describe("generation limit (12)", () => {
  it("counts the rows a run is about to add: 37 + 4 ads refuses, 36 + 4 allows", () => {
    expect(generationLimitMessage({ lastHour: 37, lastDay: 37, adding: 4 }, limits)).toMatch(/this hour/);
    expect(generationLimitMessage({ lastHour: 36, lastDay: 36, adding: 4 }, limits)).toBeNull();
  });

  it("40 in the last hour refuses, 39 allows", () => {
    expect(generationLimitMessage({ lastHour: 40, lastDay: 40 }, limits)).toMatch(/Demo limit reached for this hour/);
    expect(generationLimitMessage({ lastHour: 39, lastDay: 39 }, limits)).toBeNull();
  });

  it("the daily cap refuses at 150 even when the hour is quiet", () => {
    expect(generationLimitMessage({ lastHour: 0, lastDay: 150 }, limits)).toMatch(/Demo limit reached for the last 24 hours/);
    expect(generationLimitMessage({ lastHour: 0, lastDay: 149 }, limits)).toBeNull();
  });
});
