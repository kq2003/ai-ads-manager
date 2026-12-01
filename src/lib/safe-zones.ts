// Safe zones on a 1080×1920 ad (Product & UX Design glossary): the strips Instagram and TikTok cover
// with their own UI. Text and product stay out of the union of both. Used by the render step and by
// the review drawer's safe-zone preview (PR 8).
//   Instagram Stories/Reels: about the top 14% (≈250 px) and the bottom 20% (≈340 px) per Meta's guidance.
//   TikTok: a shorter top bar but a taller bottom (caption, sound, buttons) and a right-hand icon column.

export const AD_WIDTH = 1080;
export const AD_HEIGHT = 1920;

export const SAFE_ZONES = {
  instagram: { top: 250, bottom: 340, right: 0 },
  tiktok: { top: 160, bottom: 480, right: 140 },
} as const;

/** The area text must stay inside: the strictest edge of each platform. */
export const TEXT_AREA = {
  top: Math.max(SAFE_ZONES.instagram.top, SAFE_ZONES.tiktok.top),
  bottom: AD_HEIGHT - Math.max(SAFE_ZONES.instagram.bottom, SAFE_ZONES.tiktok.bottom),
  left: 120,
  right: AD_WIDTH - 140,
} as const;
