// Records the README's demo video from a running stack, and cuts its GIFs (PLAN.md §7, W11):
//
//   npm run demo [-- http://localhost:8088]
//
// Writes docs/media/demo.mp4 (1440×900, about 45 s) and one GIF per scene marked `gif`. Needs
// Docker, which runs ffmpeg. Run it against the production stack (docker-compose.prod.yml) on a
// freshly seeded city that has been busy for a few minutes, as for `npm run views`: start the API
// with Simulator__OrdersPerMinute=45, wait three minutes, then restart it at the usual rate.
//
// Each scene is filmed only while it plays: signing in and pages loading happen off camera, so
// the video is the scenes back to back.

import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:8088';
const media = fileURLToPath(new URL('../../docs/media/', import.meta.url));
const FFMPEG = 'jrottenberg/ffmpeg:7.1-alpine';
const VIEWPORT = { width: 1440, height: 900 };
const FPS = 30;
/** Long enough for a page's map, its first rider positions and its entrance to settle. */
const SETTLE_MS = 4000;

const frames = await mkdtemp(join(tmpdir(), 'dispatchly-demo-'));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEWPORT });

// The screencast runs throughout; only frames inside a scene are kept.
let latest = null;
let scene = null;
let count = 0;
const scenes = [];
const keep = async (data, at) => {
  const file = `f${String(++count).padStart(5, '0')}.jpg`;
  scene.frames.push({ file, at });
  await writeFile(join(frames, file), data);
};
await page.screencast.start({
  size: VIEWPORT,
  quality: 92,
  onFrame: ({ data, timestamp }) => {
    latest = data;
    if (scene) return keep(data, timestamp);
  },
});
// A pointer that glides to what is clicked, so the viewer sees each action.
await page.screencast.showActions({ cursor: 'pointer', style: { title: 'display: none' } });

/** Films `act` as the scene `name`; a scene with `gif` is also cut as docs/media/<name>.gif. */
async function film(name, act, { gif = false } = {}) {
  scene = { name, gif, start: Date.now(), frames: [] };
  // The screen as it is now, in case nothing on it changes for a while.
  if (latest) await keep(latest, scene.start);
  await act();
  scene.end = Date.now();
  scenes.push(scene);
  scene = null;
}
const hold = (ms) => page.waitForTimeout(ms);

/** Into the live demo as `role`, off camera, from wherever the page is. */
async function demoAs(role) {
  await page.goto(`${base}/signin`);
  await page.getByRole('button', { name: role, exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/signin'));
  await hold(SETTLE_MS);
}

// The landing page: the city live behind the pitch. Its map starts on the first move, made beside
// the headline rather than over it.
await page.goto(base);
await page.mouse.move(1150, 330);
await hold(SETTLE_MS + 2000);
await film('landing', async () => {
  await hold(4000);
  await page.getByRole('link', { name: 'Open live dashboard' }).first().click();
  await page.getByRole('button', { name: 'Dispatcher', exact: true }).waitFor();
  // The sign-in page's map starts once the browser is idle, and its riders show about 2 s in.
  await hold(2400);
});

// One click into the demo as the dispatcher, then the dashboard follows an order on its way.
await film('signin', async () => {
  await page.getByRole('button', { name: 'Dispatcher', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/dispatch');
});
await hold(SETTLE_MS);
await film(
  'dispatch',
  async () => {
    await hold(3000);
    await page.locator('li[uiOrderRow]').filter({ hasText: 'On the way' }).first().click();
    await hold(7000);
  },
  { gif: true },
);

// The customer orders, and the nearest free rider is on it before the tracking page opens.
await demoAs('Customer');
await film(
  'order',
  async () => {
    await hold(1500);
    await page.getByRole('list', { name: 'Restaurants' }).getByRole('button').first().click();
    await hold(1800);
    await page.getByRole('link', { name: 'Order from here' }).click();
    const deliverHere = page.getByRole('button', { name: 'Deliver here' });
    await deliverHere.waitFor();
    await hold(1200);
    await deliverHere.click();
    const more = page.getByRole('button', { name: /^One more / }).first();
    await more.waitFor();
    await hold(1200);
    await more.click();
    await hold(800);
    await page.getByRole('button', { name: 'Place order' }).click();
    await page.waitForURL((url) => url.pathname.startsWith('/track/'));
    await hold(5000);
  },
  { gif: true },
);

// The demo rider confirms the pickup, and the card turns to the drop. If the rider is still on a
// drop (from an earlier take, say), wait off camera for the next pickup: it shows up in real time.
await demoAs('Rider');
const pickup = page.getByText('Slide to confirm pickup');
if (!(await pickup.isVisible())) {
  console.log('Waiting for the demo rider’s next pickup…');
  await pickup.waitFor({ timeout: 20 * 60_000 });
  await hold(SETTLE_MS);
}
await film(
  'rider',
  async () => {
    await hold(2000);
    const knob = await page.locator('ui-slide-to-confirm .knob').boundingBox();
    const track = await page.locator('ui-slide-to-confirm .track').boundingBox();
    const y = knob.y + knob.height / 2;
    await page.mouse.move(knob.x + knob.width / 2, y, { steps: 8 });
    await page.mouse.down();
    await page.mouse.move(track.x + track.width - knob.width / 2, y, { steps: 20 });
    await page.mouse.up();
    await page.getByText('Slide to confirm delivery').waitFor();
    await hold(4000);
  },
  { gif: true },
);

await page.screencast.stop();
await browser.close();

// A scene's frames as ffconcat entries: each frame lasts until the next, the last until it ends.
const entries = ({ frames: shots, end }) =>
  shots
    .sort((a, b) => a.at - b.at)
    .flatMap((shot, i) => [
      `file ${shot.file}`,
      `duration ${Math.max((shots[i + 1]?.at ?? end) - shot.at, 1) / 1000}`,
    ]);
/** Writes the scenes `played`, back to back, as the ffconcat list /frames/<name>.txt. */
const list = (name, played) =>
  writeFile(
    join(frames, `${name}.txt`),
    // The concat demuxer drops the last entry's duration unless the file is listed again.
    [
      'ffconcat version 1.0',
      ...played.flatMap(entries),
      `file ${played.at(-1).frames.at(-1).file}`,
    ].join('\n'),
  );
await list('demo', scenes);

await mkdir(media, { recursive: true });
const ffmpeg = (...args) => {
  const run = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '-v',
      `${frames}:/frames`,
      '-v',
      `${media}:/media`,
      FFMPEG,
      '-loglevel',
      'error',
      '-y',
      ...args,
    ],
    { stdio: 'inherit' },
  );
  if (run.status !== 0) throw new Error(`ffmpeg exited with ${run.status}`);
};
ffmpeg(
  ...['-f', 'concat', '-i', '/frames/demo.txt'],
  ...['-vf', `fps=${FPS},format=yuv420p`, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow'],
  ...['-movflags', '+faststart', '/media/demo.mp4'],
);

let offset = 0;
for (const scene of scenes) {
  const { name, gif, start, end } = scene;
  const seconds = (end - start) / 1000;
  if (gif) {
    // Cut from the screencast's own frames, not the video, whose compression noise would change
    // every pixel of every frame. Half size, 10 fps and 128 colours made for the clip, undithered
    // (the app's colours are flat), keep each GIF a few MB: the light map's camera flights cost most.
    await list(name, [scene]);
    ffmpeg(
      ...['-f', 'concat', '-i', `/frames/${name}.txt`],
      ...[
        '-vf',
        'fps=10,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
      ],
      `/media/${name}.gif`,
    );
  }
  console.log(`${name.padEnd(9)} ${offset.toFixed(1).padStart(5)} s  +${seconds.toFixed(1)} s`);
  offset += seconds;
}
console.log(`demo.mp4 ${offset.toFixed(1)} s`);
await rm(frames, { recursive: true });
