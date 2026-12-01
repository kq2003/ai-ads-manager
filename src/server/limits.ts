import "server-only";

// Limits from Technical Design section 7. Draft values chosen for the MVP (Kai, 12-01).
export const LIMITS = {
  newStoresPerHour: 10,
  generationsPerHour: 40,
  productPagesPerResearch: 10,
  adsPerGeneration: 4,
  productsPerCampaign: { min: 1, max: 6 },
  feedbackChars: 500,
  uploadBytes: 4 * 1024 * 1024,
  homepageCharsForLlm: 12_000,
} as const;
