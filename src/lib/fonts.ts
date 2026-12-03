// The font dropdown's list (Kai, 12-02): Google Fonts that have a static bold (700) file, checked
// against the live CSS API on 12-02, so every one can be drawn as a headline by the render step
// (satori draws a variable font at regular weight only). Bebas Neue, Anton, Archivo Black and
// Abril Fatface were left out: they have no bold file.

export const FONT_LIST = [
  "Archivo",
  "Barlow",
  "Cormorant Garamond",
  "DM Sans",
  "Exo 2",
  "Figtree",
  "Fraunces",
  "Inter",
  "Josefin Sans",
  "Kanit",
  "Lato",
  "Libre Baskerville",
  "Lora",
  "Manrope",
  "Merriweather",
  "Montserrat",
  "Mulish",
  "Nunito",
  "Open Sans",
  "Oswald",
  "Outfit",
  "PT Serif",
  "Playfair Display",
  "Plus Jakarta Sans",
  "Poppins",
  "Quicksand",
  "Raleway",
  "Roboto",
  "Rubik",
  "Sora",
  "Space Grotesk",
  "Syne",
  "Titillium Web",
  "Work Sans",
] as const;

/** Firecrawl reports "Exo2"; the list says "Exo 2". Match ignoring spaces and case. */
export function sameFont(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return norm(a) === norm(b);
}

const stylesheet = (families: readonly string[]) =>
  `https://fonts.googleapis.com/css2?${families.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:wght@400;700`).join("&")}&display=swap`;

/**
 * The Google Fonts stylesheets for the previews: one for the whole list, then one per store font
 * that isn't in it. Google answers 400 for a whole stylesheet if any family is unknown (e.g.
 * "Helvetica Neue"), so a store font gets its own and can only fail alone (PR I review #1).
 */
export function previewStylesheets(storeFonts: string[] = []): string[] {
  const extra = [...new Set(storeFonts.filter((f) => f && !FONT_LIST.some((l) => sameFont(l, f))))];
  return [stylesheet(FONT_LIST), ...extra.map((f) => stylesheet([f]))];
}
