// Records a minute of the running city from the hub, for the landing page to play when the API
// can't be reached (PLAN.md §5.1: "fall back to a recorded 60-second loop"):
//
//   npm run record-city [-- http://localhost:5080]
//
// Writes public/landing/city-loop.json, in the shape LandingStore's CityRecording reads: the
// riders' snapshot and each `riders:batch` after it, the stats, each `order:placed` ping, the
// restaurants near the hero, and the demo customer's order as it was at the start.
//
// The committed recording was made from a freshly seeded city (PLAN.md §12), so the hero card
// follows #DL-4817 on its way to Lajpat Nagar: the API was started on a fresh database with
// Simulator__OrdersPerMinute=45 until about 60 orders were on the move, as in the design, then
// restarted at the usual rate, so the minute has the usual pace of new orders.

import { readFile, writeFile } from 'node:fs/promises';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';

const root = new URL('../', import.meta.url);
const tokens = JSON.parse(await readFile(new URL('../design-tokens.json', root), 'utf8'));
const LOOP_MS = parseFloat(tokens.motion.duration.fallbackLoop);
const base = process.argv[2] ?? 'http://localhost:5080';
const out = new URL('public/landing/city-loop.json', root);
/** Central Delhi, where the landing page looks up the restaurants near the hero. */
const NEAR = '28.6315,77.2167';

const json = async (path, init) => {
  const response = await fetch(base + path, init);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};
const { token } = await json('/api/v1/auth/demo', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ role: 'Customer' }),
});
const auth = { headers: { Authorization: `Bearer ${token}` } };

const hub = new HubConnectionBuilder()
  .withUrl(`${base}/hubs/live`, { accessTokenFactory: () => token })
  .configureLogging(LogLevel.Warning)
  .build();
const batches = [];
const pings = [];
// Block bodies: a handler that returns a value is taken for a client result.
hub.on('riders:batch', (batch) => {
  batches.push(batch);
});
hub.on('order:placed', (code, at) => {
  pings.push({ code, at });
});
// The recording keeps the snapshot's numbers.
hub.on('stats:changed', () => {});
await hub.start();
// Join, then read (docs/realtime.md, "Recovery"): nothing after the snapshot is missed.
await hub.invoke('JoinPublic');
const snapshot = await json('/api/v1/live/public');
const start = Date.parse(snapshot.at);
const restaurants = await json(`/api/v1/restaurants?near=${NEAR}`, auth);
const order = snapshot.demoOrder ? await json(`/api/v1/orders/${snapshot.demoOrder}`, auth) : null;
console.log(`recording ${LOOP_MS / 1000} s, following ${snapshot.demoOrder ?? 'no order'}`);

await new Promise((resolve) => setTimeout(resolve, LOOP_MS + 2000));
await hub.stop();

const within = (at) => at > 0 && at <= LOOP_MS;
const recording = {
  at: start,
  frames: [
    { at: 0, riders: snapshot.riders },
    ...batches
      .map(({ at, riders }) => ({ at: Date.parse(at) - start, riders }))
      .filter(({ at }) => within(at)),
  ],
  stats: snapshot.stats,
  orders: pings
    .map(({ code, at }) => ({ at: Date.parse(at) - start, code }))
    .filter(({ at }) => within(at)),
  restaurants: restaurants.map((r) => r.location),
  order,
};
const text = JSON.stringify(recording);
await writeFile(out, text);
console.log(
  `city-loop.json  ${Math.round(text.length / 1024)} kB, ${recording.frames.length} frames, ` +
    `${recording.orders.length} new orders, ${snapshot.riders.length} riders`,
);
