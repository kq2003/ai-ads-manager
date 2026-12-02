// Test cases 1 and 26 (Technical Design section 8).
import { describe, expect, it } from "vitest";
import { isPublicHttpUrl, normalizeStoreUrl } from "./url";

describe("normalizeStoreUrl (1)", () => {
  it.each([
    "loopycases.com",
    "https://www.loopycases.com/products/lace-floral",
    "http://LoopyCases.com/",
    "  www.loopycases.com/?ref=ig#top ",
  ])("%s → https://loopycases.com", (input) => {
    expect(normalizeStoreUrl(input)).toBe("https://loopycases.com");
  });

  it("rejects non-http schemes and bare words", () => {
    expect(() => normalizeStoreUrl("ftp://loopycases.com")).toThrow();
    expect(() => normalizeStoreUrl("loopycases")).toThrow();
    expect(() => normalizeStoreUrl("")).toThrow();
  });
});

describe("isPublicHttpUrl (26)", () => {
  it.each([
    "http://169.254.169.254/latest/meta-data",
    "http://localhost:3000",
    "http://10.0.0.1",
    "http://192.168.1.10/admin",
    "http://127.0.0.1:54321",
    "http://[::1]/",
    "file:///etc/passwd",
    "http://printer.local",
  ])("rejects %s", (url) => {
    expect(isPublicHttpUrl(url)).toBe(false);
  });

  it.each(["https://www.loopycases.com", "https://cdn.shopify.com/s/files/1/0199/7596/files/x.jpg"])(
    "accepts %s",
    (url) => {
      expect(isPublicHttpUrl(url)).toBe(true);
    },
  );
});
