// Captures the still the landing's hero map starts on (app/landing/hero-map.ts): the design's
// frame of the dark map, with no riders or chips, from the running app, as WebP:
//
//   npm run hero-still [-- http://localhost:4200]
//
// Writes public/landing/hero-still.webp, wider than the page's column at the frame's design
// height; the frame crops it to its own width and scales it to its height, as the map does.
// The output is committed; re-run this when the dark style or the hero's framing changes.

import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const root = new URL('../', import.meta.url);
const tokens = JSON.parse(await readFile(new URL('../design-tokens.json', root), 'utf8'));
const base = process.argv[2] ?? 'http://localhost:4200';
const out = new URL('public/landing/hero-still.webp', root);
const WIDTH = 1600;
const HEIGHT = parseFloat(tokens.layout.landing.heroMapHeight);
/** Long enough for the map's tiles and labels to settle. */
const SETTLE_MS = 5000;
const QUALITY = 0.8;

// Hardware WebGL: the software fallback leaves white seams between tiles.
const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({
  // Room for the frame below the header, where it stays: an ancestor holds it in place.
  viewport: { width: WIDTH, height: HEIGHT * 2 },
  // No drift: the camera holds the design's frame.
  reducedMotion: 'reduce',
});
// No city: no riders, no demo order to follow, no restaurants; just the map.
await page.route(/\/(api|hubs)\/|city-loop\.json/, (route) => route.abort());
await page.goto(base + '/');
await page.addStyleTag({
  content: `
    app-hero-map {
      position: fixed !important; inset: 0 auto auto 0; z-index: 1000;
      width: ${WIDTH}px !important; height: ${HEIGHT}px !important; max-width: none !important;
      border: none !important; border-radius: 0 !important;
      animation: none !important; transform: none !important; opacity: 1 !important;
    }
    app-hero-map > :not(app-map-view), .maplibregl-control-container { visibility: hidden; }
  `,
});
await page.locator('app-hero-map .map.ready').waitFor({ timeout: 60_000 });
await page.waitForTimeout(SETTLE_MS);
const png = await page.locator('app-hero-map app-map-view').screenshot();

const webp = await page.evaluate(
  async ([data, quality]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', quality).split(',')[1];
  },
  [png.toString('base64'), QUALITY],
);
const bytes = Buffer.from(webp, 'base64');
await writeFile(out, bytes);
console.log(`hero-still.webp  ${WIDTH}×${HEIGHT}  ${Math.round(bytes.length / 1024)} kB`);
await browser.close();
