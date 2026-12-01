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
  counts: { lastHour: number; lastDay: number; adding?: number },
  limits: { perHour: number; perDay: number } = generationLimits(),
): string | null {
  // Counts the rows this run is about to add, so a 4-ad run at 37 doesn't end at 41 (review finding).
  const adding = counts.adding ?? 1;
  if (counts.lastHour + adding > limits.perHour) return "Demo limit reached for this hour. Existing ads stay viewable; try again later.";
  if (counts.lastDay + adding > limits.perDay) return "Demo limit reached for the last 24 hours. Existing ads stay viewable; try again later.";
  return null;
}

/**
 * The limits in force. GENERATIONS_PER_HOUR / GENERATIONS_PER_DAY override them for local runs and
 * end-to-end tests, which share one local database with the integration tests.
 */
export function generationLimits(): { perHour: number; perDay: number } {
  const read = (name: string, fallback: number) => {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return { perHour: read("GENERATIONS_PER_HOUR", LIMITS.generationsPerHour), perDay: read("GENERATIONS_PER_DAY", LIMITS.generationsPerDay) };
}
