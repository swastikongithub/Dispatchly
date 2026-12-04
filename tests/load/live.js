// Live viewers: VIEWERS WebSocket clients join the public group of /hubs/live (as the landing page
// does) and stay for HOLD seconds. Measures how many rider positions reach them per second and how
// long a riders:batch takes from the server's tick (its `at`) to each client. Run k6 on the same
// machine as the API, or the clocks' difference is in the lag.
//
//   k6 run -e BASE_URL=http://localhost:8088 -e VIEWERS=500 -e HOLD=60 tests/load/live.js
import { WebSocket } from 'k6/websockets';
import { Counter, Trend } from 'k6/metrics';
import { BASE, RS } from './lib.js';

const VIEWERS = Number(__ENV.VIEWERS || 200);
const HOLD = Number(__ENV.HOLD || 60);
/** Connections open over this many seconds, not all at once. */
const RAMP = Number(__ENV.RAMP || 10);

const lag = new Trend('batch_lag', true);
const batches = new Counter('batches');
const positions = new Counter('rider_positions');
const ridersPerBatch = new Trend('riders_per_batch');

export const options = {
  scenarios: {
    viewers: {
      executor: 'per-vu-iterations',
      vus: VIEWERS,
      iterations: 1,
      maxDuration: `${RAMP + HOLD + 30}s`,
    },
  },
  thresholds: {
    batch_lag: ['p(95)<1000'],
    batches: [`count>=${Math.floor((VIEWERS * HOLD) / 2) * 0.9}`],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

export default function () {
  // Spread the connections over RAMP seconds.
  setTimeout(watch, ((__VU - 1) / VIEWERS) * RAMP * 1000);
}

function watch() {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/hubs/live`);
  let pinger;
  ws.onopen = () => {
    ws.send(JSON.stringify({ protocol: 'json', version: 1 }) + RS);
    // The hub closes a connection it hasn't heard from in 30 s.
    pinger = setInterval(() => ws.send(JSON.stringify({ type: 6 }) + RS), 10_000);
    setTimeout(() => {
      clearInterval(pinger);
      ws.close();
    }, HOLD * 1000);
  };
  ws.onmessage = (event) => {
    for (const frame of event.data.split(RS)) {
      if (!frame) continue;
      const message = JSON.parse(frame);
      if (message.type === undefined) {
        // The handshake's answer: join the group the landing page watches.
        ws.send(JSON.stringify({ type: 1, target: 'JoinPublic', arguments: [], invocationId: '1' }) + RS);
      } else if (message.type === 1 && message.target === 'riders:batch') {
        const batch = message.arguments[0];
        lag.add(Date.now() - Date.parse(batch.at));
        batches.add(1);
        positions.add(batch.riders.length);
        ridersPerBatch.add(batch.riders.length);
      } else if (message.type === 3 && message.error) {
        throw new Error(`JoinPublic failed: ${message.error}`);
      } else if (message.type === 7) {
        throw new Error(`The hub closed the connection: ${message.error ?? 'no reason given'}`);
      }
    }
  };
  ws.onerror = (event) => {
    clearInterval(pinger);
    throw new Error(`WebSocket error: ${event.error}`);
  };
}
