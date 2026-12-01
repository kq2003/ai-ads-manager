// Renders one ad from a local image (no image model call), to look at the layout by eye.
// Usage: node --conditions=react-server --import tsx scripts/try-render.ts <scene.jpg> <out.png> [logo.png]
import { readFileSync, writeFileSync } from "node:fs";
import { loadBrandFonts } from "../src/server/render/fonts";
import { renderVariant } from "../src/server/render/render";

async function main() {
  const [scene, out, logo] = process.argv.slice(2);
  const fonts = await loadBrandFonts({ heading: "Exo2", body: "Roboto" }, null);
  console.log("fonts:", fonts.headline.name, fonts.text.name);
  const png = await renderVariant(readFileSync(scene), {
    headline: "Cozy season, right in your hand",
    cta: "Shop now",
    offer: null,
    colors: ["#8FE8B3", "#FDDFEA", "#FFFFFF", "#000000"],
    logoPng: logo ? readFileSync(logo) : null,
    fonts,
  });
  writeFileSync(out, png);
  console.log("wrote", out, png.length, "bytes");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
