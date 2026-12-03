// Splits the city along the Yamuna into the two zones riders are dispatched within (PLAN.md §3.3,
// §3.5): the west bank and the east bank. The river is OpenStreetMap's, read with osmium from the
// extract tools/prepare-osrm.mjs clipped, so the zones and the roads come from the same data.
// Needs Docker and that extract.
//
//   node tools/prepare-osrm.mjs        # once, if data/osrm/delhi.osm.pbf isn't there yet
//   node tools/build-delhi-zones.mjs
//
// Writes src/Dispatchly.Infrastructure/Zones/delhi-zones.json. The data is © OpenStreetMap
// contributors under the ODbL; the file says so, and the maps already credit OpenStreetMap.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = resolve(ROOT, 'data/osrm');
const OUT = resolve(ROOT, 'src/Dispatchly.Infrastructure/Zones/delhi-zones.json');
const OSMIUM_IMAGE = 'debian:trixie-slim';
/** West, south, east, north: the extract's box (tools/prepare-osrm.mjs). Riders can't leave it. */
const BBOX = [77.05, 28.45, 77.4, 28.75];
/** Points closer than this to the simplified river are dropped. */
const TOLERANCE_METERS = 10;

if (!existsSync(resolve(DATA, 'delhi.osm.pbf'))) {
  throw new Error('No data/osrm/delhi.osm.pbf: run node tools/prepare-osrm.mjs first.');
}

const { status } = spawnSync(
  'docker',
  [
    'run', '--rm', '-v', `${DATA}:/data`, OSMIUM_IMAGE, 'sh', '-c',
    'apt-get update -qq && apt-get install -y -qq osmium-tool > /dev/null && ' +
      'osmium tags-filter /data/delhi.osm.pbf w/waterway=river --overwrite -o /data/rivers.osm.pbf && ' +
      'osmium export /data/rivers.osm.pbf -f geojsonseq --overwrite -o /data/rivers.geojsonseq',
  ],
  { stdio: 'inherit' },
);
if (status !== 0) throw new Error(`osmium failed with exit code ${status}`);

// The Yamuna's ways, joined end to end. osmium keeps the ways whole, so they run past the box.
const ways = readFileSync(resolve(DATA, 'rivers.geojsonseq'), 'utf8')
  .split('\n')
  .map((line) => line.replace(/^\x1e/, '').trim())
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter((f) => f.geometry.type === 'LineString' && f.properties['name:en'] === 'Yamuna River')
  .map((f) => f.geometry.coordinates);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
let river = ways.shift();
while (ways.length) {
  const next = ways.findIndex((w) => same(w[0], river.at(-1)));
  const before = ways.findIndex((w) => same(w.at(-1), river[0]));
  if (next >= 0) river = [...river, ...ways.splice(next, 1)[0].slice(1)];
  else if (before >= 0) river = [...ways.splice(before, 1)[0], ...river.slice(1)];
  else throw new Error(`The Yamuna's ways don't join up: ${ways.length} left over.`);
}
// It flows south.
if (river[0][1] < river.at(-1)[1]) river.reverse();

// Metres on a local flat projection: plenty for a city this size.
const [W, S, E, N] = BBOX;
const M_PER_LAT = 110_574;
const M_PER_LNG = 111_320 * Math.cos((((S + N) / 2) * Math.PI) / 180);

/** Douglas–Peucker on the projected points. */
function simplify(points) {
  const xy = ([lng, lat]) => [lng * M_PER_LNG, lat * M_PER_LAT];
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const [ax, ay] = xy(points[first]);
    const [bx, by] = xy(points[last]);
    const [dx, dy] = [bx - ax, by - ay];
    const length2 = dx * dx + dy * dy;
    let [farthest, max] = [-1, TOLERANCE_METERS];
    for (let i = first + 1; i < last; i++) {
      const [px, py] = xy(points[i]);
      const t = length2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > max) [farthest, max] = [i, d];
    }
    if (farthest >= 0) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// The stretch inside the box: where the river crosses into it and where it crosses out. It has to
// cross each way once, or the box isn't split in two.
const inside = ([lng, lat]) => lng > W && lng < E && lat > S && lat < N;
/** Where the segment a→b, a inside the box and b out of it or the other way round, crosses its edge. */
function edgePoint(a, b) {
  let [best, point] = [Infinity, null];
  for (const [i, edge] of [[0, W], [0, E], [1, S], [1, N]]) {
    const t = (edge - a[i]) / (b[i] - a[i]);
    const at = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    at[i] = edge; // exactly on it, for along() below
    if (t >= 0 && t <= 1 && t < best && at[0] >= W && at[0] <= E && at[1] >= S && at[1] <= N) [best, point] = [t, at];
  }
  return point;
}
const crossings = river.slice(1).flatMap((p, i) => (inside(p) !== inside(river[i]) ? [i] : []));
if (crossings.length !== 2 || inside(river[0])) {
  throw new Error(`The Yamuna crosses the box's edge ${crossings.length} times; expected in once, out once.`);
}
const [into, outOf] = crossings;
const entry = edgePoint(river[into + 1], river[into]);
const exit = edgePoint(river[outOf], river[outOf + 1]);
const stretch = simplify([entry, ...river.slice(into + 1, outOf + 1), exit]);

// Round the box's edge from where the river leaves it back to where it came in: clockwise (north
// up) goes round by the west, so that side is the west bank; anticlockwise, the east bank.
const perimeter = 2 * (E - W) + 2 * (N - S);
const along = ([lng, lat]) =>
  lat === N ? lng - W
  : lng === E ? E - W + (N - lat)
  : lat === S ? E - W + (N - S) + (E - lng)
  : 2 * (E - W) + (N - S) + (lat - S);
const corners = [[W, N], [E, N], [E, S], [W, S]];
const ahead = (from, p) => (along(p) - along(from) + perimeter) % perimeter;
function round(from, to, clockwise) {
  const gap = (p) => (clockwise ? ahead(from, p) : ahead(p, from));
  return corners.filter((c) => gap(c) > 0 && gap(c) < gap(to)).sort((a, b) => gap(a) - gap(b));
}
const ring = (clockwise) => [...stretch, ...round(exit, entry, clockwise), entry];

/** Anticlockwise, as GeoJSON has outer rings. */
function anticlockwise(points) {
  const twiceArea = points.slice(1).reduce((sum, p, i) => sum + (points[i][0] * p[1] - p[0] * points[i][1]), 0);
  return twiceArea < 0 ? [...points].reverse() : points;
}
const r5 = (value) => Math.round(value * 1e5) / 1e5;
const flat = (points) => anticlockwise(points).flatMap(([lng, lat]) => [r5(lat), r5(lng)]);

const file = {
  source: 'OpenStreetMap: the Yamuna (waterway=river), read with osmium (tools/build-delhi-zones.mjs)',
  license: '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)',
  built: new Date().toISOString().slice(0, 10),
  bbox: BBOX,
  // Each zone: its outer ring, a flat [lat, lng, lat, lng, …] line whose last point is its first.
  zones: [
    { name: 'West bank', ring: flat(ring(true)) },
    { name: 'East bank', ring: flat(ring(false)) },
  ],
};
await writeFile(OUT, JSON.stringify(file) + '\n');
console.log(`The Yamuna in ${stretch.length} points, entering at ${entry.map(r5)} and leaving at ${exit.map(r5)} → ${OUT}`);
