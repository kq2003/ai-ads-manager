// Prices in the store's own currency (Kai, 12-02).
import { describe, expect, it } from "vitest";
import { formatPrice } from "./campaign";

describe("formatPrice", () => {
  it("uses the store's currency, or no symbol when it isn't known", () => {
    expect(formatPrice(42.99, "USD")).toBe("$42.99");
    expect(formatPrice(42.99, "CAD")).toBe("CA$42.99");
    expect(formatPrice(42.99, null)).toBe("42.99");
    expect(formatPrice(null, "USD")).toBe("");
    expect(formatPrice(5, "NOT-A-CODE")).toBe("5.00");
  });
});
