// Shared by the k6 scripts in this folder. See README, "Load tests".
import http from 'k6/http';

/** Where the stack is: the web app's address, which passes /api and /hubs to the API. */
export const BASE = (__ENV.BASE_URL || 'http://localhost:8088').replace(/\/$/, '');

/** A token for the seeded demo account of that role (POST /api/v1/auth/demo). */
export function demoToken(role) {
  const response = http.post(`${BASE}/api/v1/auth/demo`, JSON.stringify({ role }), {
    headers: { 'Content-Type': 'application/json' },
  });
  if (response.status !== 200) throw new Error(`Demo sign-in as ${role}: ${response.status}`);
  return response.json('token');
}

export function auth(token) {
  return { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } };
}

/** SignalR's JSON protocol ends every message with this character. */
export const RS = '\x1e';
