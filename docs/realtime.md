# Dispatchly real-time contract

The web app and the mobile app (PLAN.md Part B) both rely on this contract. Changing it needs approval (CLAUDE.md).

## Contents

- [Connecting](#connecting)
- [Joining groups](#joining-groups)
- [Messages](#messages)
- [Payloads](#payloads)
- [Snapshots](#snapshots)
- [Recovery: snapshot first, then newer messages](#recovery-snapshot-first-then-newer-messages)
- [Notes](#notes)

## Connecting

SignalR hub: **`/hubs/live`**, served by the API (for example `http://localhost:5080/hubs/live`).

- JSON protocol. Names are camelCase and enums are names (`"Delivering"`), as in the REST API. Times are ISO 8601 in UTC.
- Pass the JWT from `POST /api/v1/auth/demo` as **`?access_token=<jwt>`**. Browsers can't set headers on a WebSocket, so the hub reads the token from the query string (only on `/hubs/live`). With the JS client, use `accessTokenFactory`, which does this for you.
- No token is needed to connect. Each group checks who is asking when you join it.
- When the token expires, the server closes the connection. Sign in again and reconnect.

```ts
const connection = new HubConnectionBuilder()
  .withUrl("/hubs/live", { accessTokenFactory: () => token })
  .withAutomaticReconnect([0, 2_000, 5_000, 10_000, 30_000])
  .build();
```

## Joining groups

Joining is a call from the client to the server. A new connection is in no group, and that includes a reconnect. So **call your `Join…` again every time you connect or reconnect.**

| Call               | Who may call it                    | Group          |
| ------------------ | ---------------------------------- | -------------- |
| `JoinPublic()`     | anyone, signed in or not           | `public`       |
| `JoinDispatch()`   | dispatcher                         | `dispatch`     |
| `JoinOrder(code)`  | the customer who placed that order | `order:{code}` |
| `LeaveOrder(code)` | anyone; does nothing if not joined | —              |
| `JoinRider()`      | rider                              | `rider:{id}`   |

A refused join fails the call with a `HubException`. The client's error message ends with the reason:

| Reason         | Meaning                                                                     |
| -------------- | --------------------------------------------------------------------------- |
| `unauthorized` | No valid token. Sign in (again) and reconnect.                              |
| `forbidden`    | Signed in, but this group is for another role.                              |
| `not_found`    | `JoinOrder` only: no such order, or not yours. These look alike on purpose. |

The JS client rejects with an `Error` whose message reads `An unexpected error occurred invoking 'JoinOrder' on the server. HubException: not_found`. Check the end of the message with `message.endsWith('HubException: not_found')`.

## Messages

All messages go from the server to the client.

- **Every message carries the server time it was built at, `at`.**
  - Real-time-only payloads carry it inside the payload.
  - Messages whose payload is a REST record carry it as a second argument. Their handler takes `(payload, at)`.
- Send times are approximate. "Every 2 s" means one message per tick for the whole group, never one per rider.

| Message           | Group                | Arguments                  | When                                                                                                                                                                 |
| ----------------- | -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `riders:batch`    | `dispatch`, `public` | `RidersBatch`              | Every 2 s, with every rider on shift.                                                                                                                                |
| `stats:changed`   | `dispatch`, `public` | `LiveStats`, `at`          | When any number changes. Checked every 2 s.                                                                                                                          |
| `order:changed`   | `dispatch`           | `OrderSummary`, `at`       | When an order is placed, assigned, reassigned, picked up, on the way, delivered or cancelled, its shown ETA minute or lateness changes, or its rider gets a new way. |
| `order:changed`   | `order:{code}`       | `OrderDetails`, `at`       | When the order is assigned, reassigned, picked up, on the way, delivered or cancelled, or its rider gets a new way. Includes `deliveryCode`.                         |
| `order:placed`    | `public`             | `code`, `at`               | When an order is placed: its code (a string) and nothing else about it.                                                                                              |
| `rider:position`  | `order:{code}`       | `RiderPosition`            | Every 2 s while the order has a rider.                                                                                                                               |
| `eta:changed`     | `order:{code}`       | `EtaChanged`               | When the ETA moves to another minute, or lateness changes. Also sent the first time an order is seen after a restart.                                                |
| `task:assigned`   | `rider:{id}`         | `RiderTaskView`, `at`      | When the rider gets a new order, by assignment or reassignment.                                                                                                      |
| `task:changed`    | `rider:{id}`         | `RiderTaskView`, `at`      | When the rider's task changes. `task` is `null` when it was delivered, reassigned away or cancelled.                                                                 |
| `support:message` | `order:{code}`       | `SupportMessageView`, `at` | For each message added to the customer's support chat for the order, including the customer's own and the automatic reply.                                           |
| `support:message` | `rider:{id}`         | `SupportMessageView`, `at` | For each message added to the rider's chat with dispatch for their order, including the rider's own and the automatic reply.                                         |
| `support:changed` | `dispatch`           | `SupportChat`, `at`        | For each message added to any chat, a customer's or a rider's. `lastMessage` is that message, and `party` says whose chat it is.                                     |

A rider gets a new way when they ride more than 150 m off theirs: before pickup a new `pickupRoute`, after it a new `route` (the part already ridden, then the new way). The rider app hears of it as `task:changed`.

`OrderSummary`, `OrderDetails`, `RiderTaskView`, `LiveStats`, `SupportMessageView` and `SupportChat` are exactly what the REST API returns (`GET /orders`, `GET /orders/{code}`, `GET /rider/task`, `GET /stats/live`, `GET /orders/{code}/support` or `GET /orders/{code}/support/rider`, `GET /support`). The OpenAPI document has their schemas.

The `public` group never gets names, phone numbers, addresses or order details: it gets positions, statuses, the city's aggregate numbers and the codes of new orders.

## Payloads

### `riders:batch`: `RidersBatch`

```json
{
  "at": "2026-11-27T07:30:02.004Z",
  "riders": [
    [17, 28.60031, 77.22702, 184, "Delivering"],
    [18, 28.5679, 77.2436, 0, "Available"]
  ]
}
```

- Each rider is a `RiderPoint`: the array `[id, lat, lng, bearing, status]`. That keeps a batch of 500 riders small.
  - `lat` and `lng` are rounded to 5 decimals, about 1 m.
  - `bearing` is a whole number of degrees, 0–359, clockwise from north.
  - `status` is `Available`, `Assigned`, `AtRestaurant` or `Delivering`.
- Every rider on shift is in every batch. **A rider missing from a batch went offline.** Remove them from the map.
- Interpolate each marker from where it is towards the new position over the next ~2 s (PLAN.md §6.2), using `at` to pace it.

### `stats:changed`: `LiveStats`, `at`

```json
{
  "ridersOnline": 142,
  "ridersFree": 84,
  "ridersOnDelivery": 58,
  "activeOrders": 61,
  "needsRider": 3,
  "runningLate": 4,
  "averageDeliveryMinutes": 27,
  "deliveredToday": 412
}
```

`averageDeliveryMinutes` is from placed to delivered over the last hour. It is `null` when nothing was delivered in that hour. `deliveredToday` counts from midnight in Delhi.

### `rider:position`: `RiderPosition`

```json
{
  "at": "2026-11-27T07:30:02.004Z",
  "code": "DL-4817",
  "riderId": 17,
  "location": { "lat": 28.600312, "lng": 77.227021 },
  "bearing": 184.2,
  "remainingMeters": 2140,
  "street": "Mathura Road"
}
```

- `remainingMeters` is how far the rider still has to ride along the roads: what is left of their way from the point on it nearest them. Before pickup, that is via the restaurant.
- `street` names the main road the rider is on, from OpenStreetMap: the nearest named road within 250 m, or `null` when there isn't one. The tracking page says "…and is riding down Mathura Road". The rider card in `OrderDetails` carries the same `street`.

### `eta:changed`: `EtaChanged`

```json
{
  "at": "2026-11-27T07:30:02.004Z",
  "code": "DL-4817",
  "estimatedDeliveryAt": "2026-11-27T07:52:40Z",
  "isLate": true,
  "minutesLate": 3
}
```

The server decides the ETA and lateness. Show them as they come, and don't work them out on the client.

## Snapshots

A client starts from a snapshot and then applies messages on top of it. Snapshots are REST calls under `/api/v1`.

| Method | Path                    | Who        | Returns                                                                                               |
| ------ | ----------------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/live/snapshot` | dispatcher | `{ at, riders: LiveRider[], orders: OrderSummary[], stats: LiveStats, restaurants: RestaurantPin[] }` |
| GET    | `/api/v1/live/public`   | anyone     | `{ at, riders: RiderPoint[], stats: LiveStats, demoOrder: string \| null }`                           |

- `GET /live/snapshot` returns:
  - every rider on shift, each with name, vehicle, plate, phone, status and `deliveriesToday` (since midnight in Delhi), plus `orderCode` when the rider is on an order
  - the order queue, in the same order as `GET /orders`. Each `OrderSummary` carries what the map draws: `restaurantId`, `restaurantLocation`, `dropLocation`, the `route` from restaurant to drop and, until pickup, the rider's `pickupRoute` to the restaurant. Both follow the roads. `order:changed` to `dispatch` carries the same fields.
  - the same stats as `GET /stats/live`
  - every restaurant (`id`, `name`, `area`, `location`), for the map's restaurant pins
- Riders who come on shift after the snapshot appear in `riders:batch` with a position and status only. Fetch the snapshot again to get their names.
- `GET /live/public` returns what the landing page needs: positions as `RiderPoint` arrays, the stats, and `demoOrder`.
  - `demoOrder` is the code of the demo customer's order furthest along (on the way before picked up before assigned before searching), or `null` when they have none on the go. The simulator places one for them every few minutes (`Simulator:DemoCustomerOrderEvery`), so there's nearly always one.
  - The landing page follows it as the demo customer: `POST /auth/demo` with `Customer`, then `GET /orders/{code}` and `JoinOrder`, as the tracking page does. When it's delivered or cancelled, it fetches `GET /live/public` again for the next one.
- The other screens start from their own REST call:
  - the customer's tracking page: `GET /orders/{code}`
  - the rider app: `GET /rider/task`
  - a customer's support chat: `GET /orders/{code}/support` (the customer, or a dispatcher)
  - a rider's chat with dispatch about their order: `GET /orders/{code}/support/rider` (the order's rider, or a dispatcher)
  - the dispatchers' inbox: `GET /support`, with one row per order and party

## Recovery: snapshot first, then newer messages

Do the same thing on first load and after every reconnect:

1. **Connect, register your handlers and join your groups.** From here on, buffer the messages that arrive.
2. **GET the snapshot** (or the screen's REST call) and render it.
3. **Apply the buffered and later messages, but only those whose `at` is newer than the snapshot's.** For `GET /orders/{code}` and `GET /rider/task`, which have no `at`, use the time you sent the request.

Joining before the GET means nothing is missed between them. The `at` check drops what the snapshot already includes.

Messages can arrive out of order across entities, so keep the latest `at` you applied for each entity and drop anything older:

- per order code for `order:changed`, `rider:position` and `eta:changed`
- per rider for the task messages
- once for `riders:batch` and once for `stats:changed`

Support messages are only ever added, never changed, so a chat needs no `at` check: merge what you have with what arrives by `id`, and order by `id`. Keep the inbox's newest row per order code and `party`.

While reconnecting, keep the last state on screen with the reconnecting state from the designs. Don't clear it. `withAutomaticReconnect` handles the backoff. If it gives up, keep retrying more slowly with a fresh token.

## Notes

- **Ticks:** the server ticks every 2 s (`Live:BatchInterval`). One tick sends:
  - one `riders:batch`
  - one `rider:position` per active order with a rider
  - any `eta:changed`
  - `stats:changed` if the numbers changed
- **Publishing:**
  - Changes are published after the database commit, built from a fresh read.
  - A failure to publish is logged and never fails the REST call that caused it. Reconnecting and re-reading the snapshot recovers from anything missed.
- **The rider app's own position:**
  - The `rider:{id}` group gets task messages and the rider's own support chat, never positions. The rider app shows its own GPS position.
  - The rider app reports that position with `POST /rider/location`. `task:changed` brings the server's view (for example, "At restaurant" when the rider arrives).
- **Positions:** riders' latest positions live in Redis, so `riders:batch`, `rider:position` and the snapshots show every rider where their last fix put them, whichever API instance it reached.
- **Several API instances:** messages go through Redis (the SignalR backplane), so a message reaches clients connected to any instance. Run the 2 s tick (`Workers:LiveBroadcast`) and the city simulator (`Simulator:Enabled`) on one instance only. Each instance's tick reaches every client, so a second one would send every message twice, and a second simulator would add its own orders.
