// Store URL rules (Technical Design sections 4 and 7). Pure functions, used on both sides.
import { isIP } from "node:net";

/**
 * Turns whatever the user pasted into the brand's canonical store URL: https, lowercase host,
 * no "www.", no path, query or fragment. "loopycases.com", "https://www.loopycases.com/products/lace-floral"
 * and "http://LoopyCases.com/" all become "https://loopycases.com". Fetches follow the store's own
 * redirect to www if it has one.
 */
export function normalizeStoreUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("empty URL");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("only http and https URLs are supported");
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!host.includes(".")) throw new Error("not a public host name");
  return `https://${host}`;
}

const PRIVATE_V4 = [
  [10, 0, 0, 0, 8],
  [127, 0, 0, 0, 8],
  [169, 254, 0, 0, 16],
  [172, 16, 0, 0, 12],
  [192, 168, 0, 0, 16],
  [100, 64, 0, 0, 10],
  [0, 0, 0, 0, 8],
] as const;

function isPrivateIpv4(ip: string): boolean {
  const n = ip.split(".").map(Number);
  const value = ((n[0] << 24) | (n[1] << 16) | (n[2] << 8) | n[3]) >>> 0;
  return PRIVATE_V4.some(([a, b, c, d, bits]) => {
    const base = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
    const mask = (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (base & mask);
  });
}

/**
 * First-line check for URLs from users or scraped pages, before any network call: http(s) only, no
 * localhost or *.local, no private, loopback, link-local or cloud-metadata IP literals. The DNS-level
 * check happens at connection time in guarded-fetch (src/server/clients/http.ts).
 */
export function isPublicHttpUrl(input: string): boolean {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  const kind = isIP(host);
  if (kind === 4) return !isPrivateIpv4(host);
  if (kind === 6) return !(host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80") || host === "::");
  return host.includes(".");
}
