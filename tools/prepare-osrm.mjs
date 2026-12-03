// Builds the road network the API routes on (PLAN.md §2, §9): OpenStreetMap's northern India
// extract from Geofabrik, clipped to Delhi with osmium, prepared for OSRM's MLD algorithm with the
// two-wheeler profile in tools/osrm/. Needs Docker; takes a few minutes the first time.
//
//   node tools/prepare-osrm.mjs            # then: docker compose up -d osrm
//
// Everything goes in data/osrm/ (git-ignored). The download is kept for the next run; delete it to
// fetch a newer one. The data is © OpenStreetMap contributors under the ODbL, which the maps credit.

import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = resolve(ROOT, 'data/osrm');
const PROFILE = resolve(ROOT, 'tools/osrm/delhi-two-wheeler.lua');
const EXTRACT_URL = 'https://download.geofabrik.de/asia/india/northern-zone-latest.osm.pbf';
const EXTRACT = 'northern-zone-latest.osm.pbf';
/** The same image as the osrm service in docker-compose.yml. */
const OSRM_IMAGE = 'ghcr.io/project-osrm/osrm-backend:v26.11.0-debian';
const OSMIUM_IMAGE = 'debian:trixie-slim';
/** West, south, east, north: every seeded area and drop (PLAN.md §12), with roads around them. */
const BBOX = [77.05, 28.45, 77.4, 28.75];

mkdirSync(DATA, { recursive: true });

if (!existsSync(resolve(DATA, EXTRACT))) {
  console.log(`Downloading ${EXTRACT_URL} (about 225 MB)…`);
  const response = await fetch(EXTRACT_URL, { headers: { 'User-Agent': 'dispatchly-osrm-prepare' } });
  if (!response.ok || !response.body) throw new Error(`Geofabrik answered ${response.status}`);
  // Written under another name first, so a broken download is never taken for a whole one.
  const partial = resolve(DATA, `${EXTRACT}.part`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
  renameSync(partial, resolve(DATA, EXTRACT));
}

function docker(...args) {
  console.log(`> docker ${args.join(' ')}`);
  const { status } = spawnSync('docker', args, { stdio: 'inherit' });
  if (status !== 0) throw new Error(`docker ${args[0]} … failed with exit code ${status}`);
}

const data = ['--rm', '-v', `${DATA}:/data`];
docker(
  'run', ...data, OSMIUM_IMAGE, 'sh', '-c',
  'apt-get update -qq && apt-get install -y -qq osmium-tool > /dev/null && ' +
    `osmium extract --bbox ${BBOX.join(',')} --overwrite -o /data/delhi.osm.pbf /data/${EXTRACT}`,
);
docker(
  'run', ...data, '-v', `${PROFILE}:/opt/delhi-two-wheeler.lua:ro`, OSRM_IMAGE,
  'osrm-extract', '-p', '/opt/delhi-two-wheeler.lua', '/data/delhi.osm.pbf',
);
docker('run', ...data, OSRM_IMAGE, 'osrm-partition', '/data/delhi.osrm');
docker('run', ...data, OSRM_IMAGE, 'osrm-customize', '/data/delhi.osrm');
console.log(`Ready in ${DATA}. Start it with: docker compose up -d osrm`);
