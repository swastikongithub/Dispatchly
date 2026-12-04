// Order placement: customers place orders with POST /api/v1/orders, which looks for the nearest free
// rider in the same request (PLAN.md §3.5). Two scenarios, one after the other:
//   burst   BURST orders at the same moment, while riders are free but fewer than the orders.
//           Afterwards double-assignments.sql must return no rows.
//   steady  RATE orders a second for DURATION seconds: how long placing an order takes. The burst
//           has taken most riders by then, so most of these are still searching when answered.
// Every order is real, so run it against a throwaway stack, not the live demo.
//
//   k6 run -e BASE_URL=http://localhost:8088 -e RATE=10 -e DURATION=60 -e BURST=200 tests/load/orders.js
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { auth, BASE, demoToken } from './lib.js';

const RATE = Number(__ENV.RATE || 10);
const DURATION = Number(__ENV.DURATION || 60);
const BURST = Number(__ENV.BURST || 200);

const assigned = new Counter('orders_assigned');
const searching = new Counter('orders_searching');

export const options = {
  scenarios: {
    burst: {
      executor: 'shared-iterations',
      vus: BURST,
      iterations: BURST,
      maxDuration: '30s',
    },
    steady: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: `${DURATION}s`,
      preAllocatedVUs: RATE * 2,
      maxVUs: RATE * 10,
      startTime: '35s',
    },
  },
  thresholds: {
    'http_req_duration{scenario:steady}': ['p(95)<500'],
    'http_req_duration{scenario:burst}': ['p(95)<5000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate==1'],
    // Listed so the summary shows how each scenario split between found a rider and still searching.
    'orders_assigned{scenario:burst}': ['count>0'],
    'orders_searching{scenario:burst}': ['count>=0'],
    'orders_assigned{scenario:steady}': ['count>=0'],
    'orders_searching{scenario:steady}': ['count>=0'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

/** About 600 m of latitude: drops go north or south of the restaurant, so they stay on its side of the Yamuna. */
const DROP_OFFSET = 0.0054;

export function setup() {
  const token = demoToken('Customer');
  const response = http.get(`${BASE}/api/v1/restaurants?near=28.6315,77.2167`, auth(token));
  if (response.status !== 200) throw new Error(`Restaurants: ${response.status}`);
  const restaurants = response.json().map((r) => ({ id: r.id, location: r.location, items: r.menu.map((m) => m.id) }));
  return { token, restaurants };
}

export default function ({ token, restaurants }) {
  const restaurant = restaurants[Math.floor(Math.random() * restaurants.length)];
  const item = restaurant.items[Math.floor(Math.random() * restaurant.items.length)];
  const north = Math.random() < 0.5 ? 1 : -1;
  const body = {
    restaurantId: restaurant.id,
    items: [{ menuItemId: item, quantity: 1 }],
    drop: {
      lat: restaurant.location.lat + north * DROP_OFFSET,
      lng: restaurant.location.lng,
      address: 'B-14, Lajpat Nagar II',
      area: 'Lajpat Nagar II',
      label: 'Home',
    },
    payment: 'Online',
  };
  const response = http.post(`${BASE}/api/v1/orders`, JSON.stringify(body), auth(token));
  check(response, { 'order placed': (r) => r.status === 201 });
  if (response.status !== 201) return;
  const status = response.json('status');
  if (status === 'Assigned') assigned.add(1);
  else if (status === 'Searching') searching.add(1);
}
