// Small pure helpers for logos and images.

/** Firecrawl sometimes returns a logo as an inline SVG inside a data URL (Ruggable, probe T4). */
export function isSvgDataUrl(value: string | null | undefined): boolean {
  return !!value && /^data:image\/svg\+xml[;,]/i.test(value);
}

export function isDataUrl(value: string | null | undefined): boolean {
  return !!value && /^data:/i.test(value);
}

/** Decodes a data URL (base64 or percent-encoded) into bytes and its media type. */
export function decodeDataUrl(value: string): { bytes: Buffer; mediaType: string } {
  const match = /^data:([^;,]+)?((?:;[^;,]+)*?)(;base64)?,([\s\S]*)$/i.exec(value);
  if (!match) throw new Error("not a data URL");
  const mediaType = (match[1] || "text/plain").toLowerCase();
  const data = match[4];
  const bytes = match[3] ? Buffer.from(data, "base64") : Buffer.from(decodeURIComponent(data), "utf8");
  return { bytes, mediaType };
}
