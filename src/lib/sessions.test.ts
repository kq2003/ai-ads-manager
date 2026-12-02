import { describe, expect, it } from "vitest";
import { dateGroup, displayTitle, sessionsCache, type SessionView } from "./sessions";

describe("sidebar helpers", () => {
  const now = new Date("2026-12-03T12:00:00");

  it("groups sessions like ChatGPT: Today, Yesterday, Previous 7 days, Older", () => {
    expect(dateGroup("2026-12-03T08:00:00", now)).toBe("Today");
    expect(dateGroup("2026-12-02T23:00:00", now)).toBe("Yesterday");
    expect(dateGroup("2026-11-27T10:00:00", now)).toBe("Previous 7 days");
    expect(dateGroup("2026-11-20T10:00:00", now)).toBe("Older");
  });

  it("shows a placeholder with the store until the session has a title", () => {
    expect(displayTitle({ title: null, brandName: "Loopy Cases" })).toBe("New chat · Loopy Cases");
    expect(displayTitle({ title: "Holiday ads", brandName: "Loopy Cases" })).toBe("Holiday ads");
  });

  it("polls only while a recent chat is still waiting for its model title", () => {
    const session = (title: string | null, minutesAgo: number): SessionView => ({
      id: "s",
      brandId: "b",
      title,
      titleSetBy: null,
      brandName: "Loopy",
      storeUrl: "https://loopycases.com",
      updatedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    });
    const interval = sessionsCache.options().refetchInterval;
    expect(interval({ state: { data: [session(null, 1)] } })).toBe(3_000);
    expect(interval({ state: { data: [session("Holiday ads", 1)] } })).toBe(false);
    expect(interval({ state: { data: [session(null, 30)] } })).toBe(false);
  });
});
