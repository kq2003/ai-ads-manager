import "server-only";
import { guardedFetch, isGuardedFetchError, readBodyAsJson } from "guarded-fetch";
import { isPublicHttpUrl } from "@/lib/url";
import { ExternalServiceError } from "@/lib/errors";

// Every fetch of a URL that came from a user or a scraped page goes through here (Technical Design
// section 7, R4 #4). guardedFetch resolves DNS, rejects private, loopback, link-local and
// cloud-metadata addresses at connection time, re-checks every redirect hop, and caps the time.

const USER_AGENT = "Mozilla/5.0 (compatible; AIAdsManager/0.1)";

function assertPublic(url: string): void {
  if (!isPublicHttpUrl(url)) {
    throw new ExternalServiceError("web", "blocked_address", `Refused to fetch a non-public address: ${url}`);
  }
}

function toExternal(error: unknown, url: string): never {
  if (error instanceof ExternalServiceError) throw error;
  if (isGuardedFetchError(error)) {
    const blocked = error.code === "hostname_unsafe" || error.code === "redirect_to_unsafe_host";
    throw new ExternalServiceError(
      "web",
      blocked ? "blocked_address" : error.code,
      `Fetching ${url} failed: ${error.message}`,
      !blocked,
    );
  }
  throw new ExternalServiceError("web", "fetch_failed", `Fetching ${url} failed`, true);
}

export async function fetchUntrusted(url: string, timeoutMs = 15_000): Promise<Response> {
  assertPublic(url);
  try {
    return await guardedFetch(url, { timeoutMs, headers: { "user-agent": USER_AGENT, accept: "*/*" } });
  } catch (error) {
    toExternal(error, url);
  }
}

export async function readJson<T>(response: Response, maxResponseBytes: number): Promise<T> {
  return (await readBodyAsJson(response, { maxResponseBytes })) as T;
}

/** Downloads bytes (an image or font) from an untrusted URL, up to `maxBytes`. */
export async function fetchBytes(url: string, maxBytes = 15 * 1024 * 1024): Promise<{ bytes: Buffer; contentType: string }> {
  const response = await fetchUntrusted(url, 20_000);
  if (!response.ok) {
    throw new ExternalServiceError("web", `http_${response.status}`, `Downloading ${url} returned HTTP ${response.status}`);
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new ExternalServiceError("web", "too_large", `${url} is larger than ${maxBytes} bytes`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new ExternalServiceError("web", "too_large", `${url} is larger than ${maxBytes} bytes`);
  return { bytes, contentType: response.headers.get("content-type") ?? "application/octet-stream" };
}
