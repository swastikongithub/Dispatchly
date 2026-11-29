// Captures the three screens in the landing page's device frames (design landing.png, "Three
// views, one live system") from the running app, as 2× WebP:
//
//   npm run views [-- http://localhost:4200]
//
// Writes public/landing/dispatch.webp, tracking.webp and rider.webp. Run it with the API on a
// freshly seeded database, so the screens show the canon orders from the designs (PLAN.md §12):
// the dashboard with #DL-4817 open, Priya tracking it, and Neha on her way to pick up #DL-4810.
// A fresh city starts quiet; to capture it as busy as the design's (about 60 active orders),
// start the API with Simulator__OrdersPerMinute=45 and wait three minutes before running this.
// The output is committed; re-run this when one of those screens changes.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const root = new URL('../', import.meta.url);
const tokens = JSON.parse(await readFile(new URL('../design-tokens.json', root), 'utf8'));
const { landing, phoneDesignSize } = tokens.layout;
const base = process.argv[2] ?? 'http://localhost:4200';
const out = new URL('public/landing/', root);
/** Long enough for the map's tiles, the first rider positions and any entrance to settle. */
const SETTLE_MS = 5000;
const QUALITY = 0.86;

const size = (value) => value.split('x').map(Number);
const [desktopWidth, desktopHeight] = size(landing.deviceDesktop);
const [phoneWidth] = size(landing.devicePhone);
const [phoneViewportWidth, phoneViewportHeight] = size(phoneDesignSize);

const SCREENS = [
  {
    file: 'dispatch.webp',
    path: '/dispatch',
    viewport: {
      width: Math.round(desktopWidth / landing.deviceDesktopScale),
      height: Math.round(desktopHeight / landing.deviceDesktopScale),
    },
    frameWidth: desktopWidth,
    // The design opens the hero order beside the map, with its whole route in view: a step
    // back from the rider, and the map moved up to show the way to the door.
    prepare: async (page) => {
      await page.getByText('#DL-4817', { exact: true }).first().click();
      await page.waitForTimeout(SETTLE_MS);
      await page.getByRole('button', { name: 'Zoom out' }).click();
      await page.waitForTimeout(SETTLE_MS);
      const { width, height } = page.viewportSize();
      await page.mouse.move(width / 2, height * 0.7);
      await page.mouse.down();
      await page.mouse.move(width / 2, height * 0.5, { steps: 12 });
      await page.mouse.up();
      await page.mouse.move(0, 0);
      // The drag can leave the list's text selected.
      await page.evaluate(() => getSelection()?.removeAllRanges());
    },
  },
  {
    file: 'tracking.webp',
    path: '/track/DL-4817',
    viewport: { width: phoneViewportWidth, height: phoneViewportHeight },
    frameWidth: phoneWidth,
    phone: true,
  },
  {
    file: 'rider.webp',
    path: '/rider',
    viewport: { width: phoneViewportWidth, height: phoneViewportHeight },
    frameWidth: phoneWidth,
    phone: true,
  },
];

const browser = await chromium.launch();
await mkdir(out, { recursive: true });
const encoder = await browser.newPage();

for (const screen of SCREENS) {
  // Twice the frame's size in device pixels: crisp on a 2× display, no larger than it needs.
  const page = await browser.newPage({
    viewport: screen.viewport,
    deviceScaleFactor: (2 * screen.frameWidth) / screen.viewport.width,
    isMobile: screen.phone ?? false,
    hasTouch: screen.phone ?? false,
    reducedMotion: 'reduce',
  });
  await page.goto(base + screen.path);
  await page.waitForTimeout(SETTLE_MS);
  await screen.prepare?.(page);
  await page.waitForTimeout(SETTLE_MS);
  const png = await page.screenshot();
  await page.close();

  const webp = await encoder.evaluate(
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
  await writeFile(new URL(screen.file, out), bytes);
  console.log(`${screen.file}  ${Math.round(bytes.length / 1024)} kB`);
}

await browser.close();
