import "server-only";

// Limits from Technical Design section 7. Draft values chosen for the MVP (Kai, 12-01).
export const LIMITS = {
  newStoresPerHour: 10,
  generationsPerHour: 40,
  /** Daily cap on top of the hourly one (draft, Kai to confirm): about $15 of images a day at most. */
  generationsPerDay: 150,
  productPagesPerResearch: 10,
  adsPerGeneration: 4,
  productsPerCampaign: { min: 1, max: 6 },
  feedbackChars: 500,
  uploadBytes: 4 * 1024 * 1024,
  homepageCharsForLlm: 12_000,
} as const;

/**
 * The per-hour (and per-day) generation limit for the whole app, counted from ad_variants rows
 * created in the window (Technical Design section 7; test 12). Returns the refusal message, or null.
 */
export function generationLimitMessage(
  counts: { lastHour: number; lastDay: number },
  limits: { perHour: number; perDay: number } = { perHour: LIMITS.generationsPerHour, perDay: LIMITS.generationsPerDay },
): string | null {
  if (counts.lastHour >= limits.perHour) return "Demo limit reached for this hour. Existing ads stay viewable; try again later.";
  if (counts.lastDay >= limits.perDay) return "Demo limit reached for today. Existing ads stay viewable; try again tomorrow.";
  return null;
}
