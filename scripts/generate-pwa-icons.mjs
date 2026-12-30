import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT_DIR, "apps", "web", "public", "icons");

const BG_COLOR = "#0A0A0A";
const MARK_COLOR = "#FAFAFA";

/**
 * Builds an HTML document rendering the Qlam mark (a crisp white rounded square
 * with a near-black "Q" centered on a near-black background).
 */
function buildIconHtml({ size, boxRatio }) {
  const boxSize = Math.round(size * boxRatio);
  const radius = Math.round(boxSize * 0.25);
  const fontSize = Math.round(boxSize * 0.56);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body {
        width: ${size}px;
        height: ${size}px;
        background: ${BG_COLOR};
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .mark {
        width: ${boxSize}px;
        height: ${boxSize}px;
        border-radius: ${radius}px;
        background: ${MARK_COLOR};
        color: ${BG_COLOR};
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-weight: 600;
        font-size: ${fontSize}px;
        line-height: 1;
        letter-spacing: -0.02em;
        padding-bottom: ${Math.round(boxSize * 0.05)}px;
      }
    </style>
  </head>
  <body>
    <div class="mark">Q</div>
  </body>
</html>`;
}

const ICONS = [
  { filename: "icon-192.png", size: 192, boxRatio: 0.75 },
  { filename: "icon-512.png", size: 512, boxRatio: 0.75 },
  { filename: "icon-512-maskable.png", size: 512, boxRatio: 0.56 },
  { filename: "apple-touch-icon.png", size: 180, boxRatio: 0.75 },
];

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });

  try {
    for (const icon of ICONS) {
      const page = await browser.newPage({
        viewport: { width: icon.size, height: icon.size },
        deviceScaleFactor: 1,
      });
      await page.setContent(buildIconHtml(icon));
      const outPath = path.join(OUT_DIR, icon.filename);
      await page.screenshot({ path: outPath, type: "png" });
      await page.close();
      console.log(`Generated ${path.relative(ROOT_DIR, outPath)} (${icon.size}x${icon.size})`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("Failed to generate PWA icons:", err);
  process.exit(1);
});
