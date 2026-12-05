# Dispatchly

Live delivery dispatch and tracking: ASP.NET Core (.NET 10) API, Angular 22 web app,
PostgreSQL 17 + PostGIS 3.5, Redis and SignalR. The build plan is in [PLAN.md](PLAN.md).

A simulated central Delhi runs all day: about 140 riders on real roads and orders that come in
busier at lunch and dinner. Each order goes to the nearest free rider the moment it's placed.
Dispatchers watch the whole city, customers follow their rider to the door, and riders confirm
pickup and delivery from their phone.

**Live: [dispatchly.space](https://dispatchly.space)**.
Choose Dispatcher, Customer or Rider on the sign-in page to look around without an account.

![The dispatcher's dashboard: the order queue, the city live, and one order followed to the door](docs/media/dispatch.gif)

**[The 45 s demo video](docs/media/demo.mp4):** the landing page, the dispatcher's dashboard, a
customer placing an order, and a rider confirming a pickup.

| A customer orders, and a rider is on it at once          | The rider confirms the pickup                             |
| -------------------------------------------------------- | --------------------------------------------------------- |
| ![Placing an order, then tracking](docs/media/order.gif) | ![The rider app's slide to confirm](docs/media/rider.gif) |

## Architecture

```mermaid
flowchart LR
    web["Angular app<br/>landing · dispatch · tracking · rider"]
    web -- "HTTPS: the app and REST /api/v1" --> caddy["Caddy<br/>TLS, static files"]
    web -- "WebSocket: SignalR /hubs/live" --> caddy
    web -. "map tiles" .-> tiles["OpenFreeMap"]
    caddy --> api
    subgraph api["ASP.NET Core API"]
        rest["REST endpoints"] --> cases["Use cases<br/>assignment, ETA, pickup, delivery"]
        sim["City simulator<br/>every 2 s"] --> cases
        retry["Assignment retry<br/>every 5 s"] --> cases
        tick["Live tick<br/>every 2 s"] --> hub["SignalR hub"]
    end
    cases --> db[("PostgreSQL 17 + PostGIS<br/>orders, riders, restaurants, zones")]
    cases --> osrm["OSRM<br/>Delhi road routes"]
    cases --> redis[("Redis<br/>latest positions,<br/>SignalR backplane")]
    tick --> redis
    hub <--> redis
    rest -. "place search" .-> photon["Photon"]
```

The simulator places orders and moves riders only through the same use cases as the apps, so
everything the demo shows went through the real assignment path. Positions and hub messages go
through Redis, so several API instances could serve clients; the simulator and the live tick run
on one.

## Hard problems

**Two orders, one free rider.** Placing an order looks for a rider in the same request, while the
retry worker and other customers' requests do the same. Each attempt is one transaction
([AssignmentService](src/Dispatchly.Application/Orders/AssignmentService.cs)): lock the order,
lock the nearest free rider with `FOR UPDATE SKIP LOCKED`, assign both, record the event, commit,
and only then publish. A second transaction doesn't wait for the rider the first has locked: it
skips that row and takes the next nearest. PostgreSQL can't lock rows straight from a KNN scan
over `geography` ("attempted to lock invisible tuple"), so
[the query](src/Dispatchly.Infrastructure/Data/EfDispatchStore.cs) finds up to 100 candidates
first, then locks one and checks its status again. [ConcurrencyTests](tests/Dispatchly.IntegrationTests/ConcurrencyTests.cs)
fires 50 orders at once at 20 free riders: exactly 20 are assigned, 30 keep searching, and no
rider has two.

**The nearest rider: PostGIS KNN.** Riders are ordered by `location <-> point` on a GiST index
over `geography`, within `ST_DWithin` of the restaurant and in its zone, so no rider is sent
across the Yamuna. An order nobody can take is retried every 5 s, the radius widening with its
age: 1.5, then 3, then 5 km.

**Real time in 2 s batches.** Sending each position as it comes would be a message per rider per
fix, for every viewer. Instead a live tick every 2 s
([LiveBroadcaster](src/Dispatchly.Application/Live/LiveBroadcaster.cs)) sends every rider on shift
in one `riders:batch` of compact `[id, lat, lng, bearing, status]` arrays with one server time.
Customers get only their own rider, and ETA and stats messages go out only when something changed.
The contract is in [docs/realtime.md](docs/realtime.md).

**Markers that glide.** A position every 2 s would make riders hop. The browser
([rider-motion.ts](web/src/app/dispatch/rider-motion.ts)) keeps each rider's last few positions
and draws them 2 s behind real time, interpolating on every animation frame. Server times map onto
the browser's clock by the smallest offset of the last 10 batches. A late update is extrapolated
for at most 1 s, then the marker holds, and bearings turn the short way round over 300 ms. Riders
are one MapLibre GeoJSON layer, not DOM elements.

## Measured

With the [k6 scripts](tests/load/) on a laptop (Intel i7-13700HX, 32 GB; Docker Desktop with 24
CPUs and 15.5 GiB): the production compose stack, a busy demo city (118 of about 140 riders on
shift, about 98 orders active), and k6 on the same machine. They'll be measured again on the live
host.

| What                                                    | Result                                                                                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 500 viewers on the live map for 60 s                    | All 500 stayed connected. A batch reached them 24 ms after its server time (median; p95 63 ms, max 98 ms)                         |
| ... what they received                                  | 15,000 batches of about 124 riders: 26,600 rider positions a second, 1.1 MB/s in all                                              |
| ... and what it cost                                    | The API peaked at half a CPU core and 272 MiB, Caddy at 82 MiB                                                                    |
| 200 orders at the same moment                           | None failed, p95 439 ms. 56 found a free rider at once and 144 kept searching. No rider got two orders; at most 21 DB connections |
| Then 10 orders a second for 60 s                        | p95 34 ms, p99 62 ms (every free rider was taken by then, so these were answered "searching")                                     |
| 50 concurrent orders, 20 free riders (ConcurrencyTests) | 20 assigned, 30 searching, no rider shared                                                                                        |
| Whole stack at rest                                     | About 540 MiB of memory                                                                                                           |

## Local development

Prerequisites: .NET 10 SDK, Node 24, Docker.

1. **Database and Redis.** Copy the example env file and set a password:

   ```bash
   cp .env.example .env
   # edit .env: set POSTGRES_PASSWORD, and change POSTGRES_HOST_PORT
   # if something else already listens on 5432
   docker compose up -d --wait db redis
   ```

   PostgreSQL + PostGIS and Redis listen on `127.0.0.1` only.

   **Road routes** (optional). Riders follow Delhi's roads when OSRM runs; without it their ways
   are straight lines. Its data is built once, with Docker: a download of about 225 MB, clipped to
   Delhi and kept in `data/osrm/` (git-ignored). The first build takes a few minutes:

   ```bash
   node tools/prepare-osrm.mjs
   docker compose up -d osrm
   ```

   The road data is © OpenStreetMap contributors, under the ODbL.

2. **API secrets.** The API reads its connection string and JWT signing key from
   [user-secrets](https://learn.microsoft.com/aspnet/core/security/app-secrets) in Development
   (and from the `ConnectionStrings__Dispatchly` and `Jwt__SigningKey` environment variables
   elsewhere). They never go in a committed file. Use the password and port from your `.env`:

   ```bash
   dotnet user-secrets --project src/Dispatchly.Api set "ConnectionStrings:Dispatchly"      "Host=localhost;Port=5432;Database=dispatchly;Username=dispatchly;Password=<POSTGRES_PASSWORD>"
   dotnet user-secrets --project src/Dispatchly.Api set "Jwt:SigningKey" "$(openssl rand -base64 48)"
   ```

   The signing key must be at least 32 characters.

   Two more are optional. The **dispatcher account** (dispatchers don't sign up) is created on
   start from `Accounts:Dispatcher:Email` and `Accounts:Dispatcher:Password`
   (`Accounts__Dispatcher__Email` and `Accounts__Dispatcher__Password` elsewhere). **Google
   sign-in** needs an OAuth client of type "Web application" with `http://localhost:4200` as an
   authorised JavaScript origin; without `Google:ClientId` and `Google:ClientSecret`
   (`Google__ClientId`, `Google__ClientSecret`) the sign-in page hides its Google button:

   ```bash
   dotnet user-secrets --project src/Dispatchly.Api set "Accounts:Dispatcher:Email"    "<email>"
   dotnet user-secrets --project src/Dispatchly.Api set "Accounts:Dispatcher:Password" "<password, 8+ characters>"
   dotnet user-secrets --project src/Dispatchly.Api set "Google:ClientId"              "<the whole client ID>"
   dotnet user-secrets --project src/Dispatchly.Api set "Google:ClientSecret"          "<secret>"
   ```

3. **API.**

   ```bash
   dotnet run --project src/Dispatchly.Api
   ```

   In Development the API applies migrations and seeds the demo city on start (PLAN.md §12):
   about 40 restaurants, 140 riders, a few hours of delivered orders and the orders from the
   designs (#DL-4810 to #DL-4823). Seeded times are relative to when it was seeded, so to start
   the demo afresh, reset the database with `docker compose down --volumes` and start again.

   It finds Redis at `127.0.0.1:6379` and OSRM at `http://127.0.0.1:5000/`
   (`ConnectionStrings:Redis` and `Routing:OsrmUrl` in `appsettings.Development.json`,
   `ConnectionStrings__Redis` and `Routing__OsrmUrl` elsewhere). Change them if you changed the
   ports in `.env`. Its keys and channels in Redis start with `Redis:Prefix` (default
   `dispatchly`), so deployments can share one.

   Health check (the database and Redis): <http://localhost:5080/health>. OpenAPI document (not
   served in Production): <http://localhost:5080/openapi/v1.json>.

4. **Web app.**

   ```bash
   cd web
   npm ci
   npm start
   ```

   Serves on <http://localhost:4200> and proxies `/api`, `/hubs` and `/health` to the API.

## API

REST under `/api/v1`, JSON in and out. Errors are
[problem details](https://www.rfc-editor.org/rfc/rfc9457) with a `code` to switch on, e.g. 409
`no_free_rider` or 422 `wrong_delivery_code`. Every call except signing in needs a bearer
token:

```bash
curl -s -X POST localhost:5080/api/v1/auth/demo -H 'Content-Type: application/json'   -d '{"role":"Dispatcher"}'   # or "Rider" (Neha Gupta), "Customer" (Priya Nair)
```

| Method | Path                                 | Who                  | What                                                                                                    |
| ------ | ------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/auth/demo`                  | anyone               | A 12-hour token for the demo dispatcher, rider or customer                                              |
| POST   | `/api/v1/auth/register`              | anyone               | Sign up as a customer: name, email, password (8+ characters), phone if you like                         |
| POST   | `/api/v1/auth/login`                 | anyone               | Sign in with an email and password; 5 wrong passwords lock it for 5 minutes                             |
| GET    | `/api/v1/auth/google`                | anyone               | The Google client ID for the sign-in popup, or null when Google isn't set up                            |
| POST   | `/api/v1/auth/google`                | anyone               | Sign in with the code from Google's popup; a new Google account is a customer                           |
| GET    | `/api/v1/me`                         | signed in            | Who is signed in: role, name, email and phone                                                           |
| PATCH  | `/api/v1/me`                         | customer account     | Add the phone number a customer needs to order (else 409 `phone_required`)                              |
| POST   | `/api/v1/riders`                     | dispatcher account   | Add a rider and the email and password they sign in with                                                |
| GET    | `/api/v1/orders?status=&late=`       | dispatcher           | The live order queue: needs rider, then running late, then by ETA                                       |
| GET    | `/api/v1/orders/{code}`              | dispatcher, customer | One order with rider, route and timeline (customers: their own)                                         |
| POST   | `/api/v1/orders`                     | customer             | Place an order; the nearest free rider is assigned straight away if there is one                        |
| POST   | `/api/v1/orders/{code}/reassign`     | dispatcher           | Hand an order that hasn't been picked up to the next nearest free rider                                 |
| GET    | `/api/v1/restaurants?near=lat,lng`   | customer             | The 20 nearest restaurants with their menus                                                             |
| GET    | `/api/v1/customer/addresses`         | customer             | The customer's saved addresses in the order saved; the order page starts at the first                   |
| POST   | `/api/v1/customer/addresses`         | customer account     | Save an address as Home, Work or a name, where a restaurant delivers (else 400 `outside_delivery_area`) |
| DELETE | `/api/v1/customer/addresses/{label}` | customer account     | Delete the address saved under that name                                                                |
| GET    | `/api/v1/customer/orders`            | customer             | The customer's orders still under way (not delivered or cancelled), newest first                        |
| GET    | `/api/v1/places?q=&near=lat,lng`     | customer             | Places in Delhi matching what's typed, nearest first (OpenStreetMap, via Photon)                        |
| GET    | `/api/v1/stats/live`                 | dispatcher           | Riders online, free and on a delivery, active orders, average delivery and more                         |
| GET    | `/api/v1/live/snapshot`              | dispatcher           | The dashboard's first paint: riders on shift, the order queue and the stats                             |
| GET    | `/api/v1/live/public`                | anyone               | The landing page's map and numbers: positions and stats, no names or orders                             |
| PUT    | `/api/v1/rider/status`               | rider                | Go online or offline                                                                                    |
| GET    | `/api/v1/rider/task`                 | rider                | The rider's day and current task                                                                        |
| POST   | `/api/v1/rider/task/pickup`          | rider                | Picked up, start ride                                                                                   |
| POST   | `/api/v1/rider/task/deliver`         | rider                | Complete the delivery with the customer's 4-digit code                                                  |
| POST   | `/api/v1/rider/location`             | rider                | A GPS position                                                                                          |

The web app's client is generated from the OpenAPI document: `web/src/app/core/api/openapi.json`
is a copy of what the API serves, and `npm run api` (in `web/`) turns it into TypeScript types
for `ApiClient`.

## Real time

The SignalR hub `/hubs/live` sends rider positions every 2 s, plus order, ETA, stats and task
changes as they happen. Its groups, messages, payloads and the reconnect rule (join, GET the
snapshot, then apply only newer messages) are in [docs/realtime.md](docs/realtime.md). The web
app and the mobile app both depend on it.

Riders' latest positions and the hub's messages go through Redis, so several API instances can
serve clients at once. Run the 2 s tick and the simulator on one of them only
(`Workers:LiveBroadcast` and `Simulator:Enabled`).

## Roads and zones

- Orders ride road routes from OSRM (PLAN.md §3.8), and ETAs come from their ride times. A rider
  more than 150 m off their way gets a new one. Without OSRM, ways are straight lines.
- The city is split along the Yamuna into two zones, and an order goes only to riders on the
  restaurant's side. They are in `src/Dispatchly.Infrastructure/Zones/delhi-zones.json`, built
  from the same road data by `node tools/build-delhi-zones.mjs`, and brought into the database on
  start.

## City simulator

The API runs a simulator that keeps the demo city alive (PLAN.md §3.7). It acts only through the
same use cases as the apps:

- Free riders drift between restaurants and go on and off shift.
- New orders come in, busier at lunch and dinner.
- Riders ride their routes to the restaurant and the door, then deliver with the code.
- Some kitchens and some roads are slow, so orders do run late.

The demo rider (Neha Gupta) rides by herself but waits for the visitor to slide "Picked up" and
"Delivered". If nobody does, she slides after `DemoRiderPatience`. The demo customer (Priya Nair)
orders every few minutes, so the landing page always has an order of hers to follow.

| Setting                            | Default    | What                                                                                             |
| ---------------------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| `Simulator:Enabled`                | `true`     | Run it. On one API instance only: each would add its own orders                                  |
| `Simulator:SpeedMultiplier`        | `1`        | Riders move this many times faster, and its own waits are shorter. Kitchens keep their prep time |
| `Simulator:OrdersPerMinute`        | `1.5`      | New orders a minute across the city, before the time-of-day curve                                |
| `Simulator:RandomSeed`             | `4817`     | The same seed gives the same speeds, delays and orders                                           |
| `Simulator:DemoRiderPatience`      | `00:02:00` | How long the demo rider waits for the visitor at the café and the door                           |
| `Simulator:DemoCustomerOrderEvery` | `00:05:00` | How often the demo customer orders, for the landing page. `00:00:00` turns it off                |
| `Simulator:TickInterval`           | `00:00:02` | How often it moves the city                                                                      |
| `Live:BatchInterval`               | `00:00:02` | How often the hub sends positions                                                                |
| `Workers:LiveBroadcast`            | `true`     | Send positions, ETAs and stats on that tick. On one API instance only                            |

Set them in `appsettings.Development.json`, with user-secrets, or as environment variables
(`Simulator__SpeedMultiplier=10`). The simulator never writes to the database itself, so orders
it places stay there like any other.

## Deploy

`docker-compose.prod.yml` runs the whole stack on one Docker host (PLAN.md §9): the API with its
simulator, the web app behind Caddy, PostgreSQL + PostGIS, Redis and OSRM. Each is restarted if
it stops, and the API applies migrations and seeds the demo city on its first start. The host must
stay on, or the city stops moving, and must accept ports 80 and 443. The running stack uses about
550 MB of memory with a busy city.

1. Install Docker and Node on the server, clone the repo, and build the road data (or copy
   `data/osrm/` from a machine that has it):

   ```bash
   node tools/prepare-osrm.mjs
   ```

2. **Settings.** `cp .env.example .env`, then set `POSTGRES_PASSWORD` (letters and digits),
   `JWT_SIGNING_KEY` (`openssl rand -hex 32`) and `SITE_ADDRESS`: the server's public name. With
   no domain, use its IP address as an [sslip.io](https://sslip.io) name, e.g. `203-0-113-7.sslip.io`
   for 203.0.113.7. The dispatcher account and Google sign-in are optional; for Google, add
   `https://<SITE_ADDRESS>` to the OAuth client's JavaScript origins.

3. **Start.**

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   curl https://<SITE_ADDRESS>/health
   ```

   Caddy gets a certificate from Let's Encrypt for `SITE_ADDRESS` and redirects HTTP to HTTPS.
   Behind a host that already does HTTPS, set `SITE_ADDRESS=:80` instead. To update, `git pull`
   and run the same `up` again.

### On Railway

The live demo runs on [Railway](https://railway.com) in Singapore, the region nearest Delhi: one
service per container, talking over Railway's private network (`<service>.railway.internal`).
Railway builds the three code services from this repository and redeploys them on each push to the
deployed branch, and it provides the HTTPS domain, so Caddy serves plain HTTP on port 80.

| Service | Source                                                | Settings                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`    | image `postgis/postgis:17-3.5`                        | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `PGDATA=/var/lib/postgresql/data/pgdata` (a folder inside the volume, which holds `lost+found`). A volume at `/var/lib/postgresql/data`                                                                                                                                                                                                                        |
| `redis` | image `redis:8.12-alpine`                             | None                                                                                                                                                                                                                                                                                                                                                                                                                |
| `osrm`  | repo, root directory `tools/osrm`                     | None. Its Dockerfile downloads and builds the road data, so `data/osrm/` isn't needed                                                                                                                                                                                                                                                                                                                               |
| `api`   | repo, Dockerfile path `src/Dispatchly.Api/Dockerfile` | Health check `/health`. `ConnectionStrings__Dispatchly=Host=db.railway.internal;Database=${{db.POSTGRES_DB}};Username=${{db.POSTGRES_USER}};Password=${{db.POSTGRES_PASSWORD}};Gss Encryption Mode=Disable;Maximum Pool Size=20`, `ConnectionStrings__Redis=redis.railway.internal:6379`, `Routing__OsrmUrl=http://osrm.railway.internal:5000/`, `Jwt__SigningKey`, `Database__Migrate=true`, `Database__Seed=true` |
| `web`   | repo, root directory `web`                            | `SITE_ADDRESS=:80`, `API_ADDRESS=api.railway.internal:8080`. A Railway domain on port 80                                                                                                                                                                                                                                                                                                                            |

Railway has no start order. A new API deployment takes traffic only once `/health` answers, and
routes fall back to straight lines while OSRM is still starting. The stack uses about 770 MB of
memory, which is most of the bill on Railway's Hobby plan.

The domain is added to `web` as a custom domain (`railway domain dispatchly.space --service web
--port 80`, the same for `www`). At the registrar, the bare domain is an `ALIAS` record and `www` a
`CNAME` to the targets Railway gives, each with Railway's `_railway-verify` TXT record. Railway
then issues and renews the certificates.

## Tests

```bash
dotnet test --solution Dispatchly.slnx
cd web && npm test -- --watch=false
```

The API's integration tests run against a real PostGIS in a throwaway container
([Testcontainers](https://dotnet.testcontainers.org/)), so Docker must be running; the first run
pulls `postgis/postgis:17-3.5` and `redis:8.12-alpine`. They include the 50-concurrent-orders
assignment test.

When the API contract changes, the OpenAPI test rewrites `web/src/app/core/api/openapi.json` and
fails. Run `npm run api` in `web/` to regenerate the client types, then commit both files. CI
fails while either is out of date.

New migrations: `dotnet tool restore`, then
`dotnet ef migrations add <Name> --project src/Dispatchly.Infrastructure`.

Stop the containers with `docker compose down` (add `--volumes` to delete the database).

**Load tests** ([k6](https://k6.io), in `tests/load/`). Run them against a throwaway copy of the
production stack, not the live demo: `orders.js` places real orders. For a local copy, set
`SITE_ADDRESS=:80` in its `.env` and use `BASE_URL=http://localhost`:

```bash
# VIEWERS clients watch the live map for HOLD seconds: positions delivered and batch lag
k6 run -e BASE_URL=http://localhost -e VIEWERS=500 -e HOLD=60 tests/load/live.js
# BURST orders at once, then RATE orders a second for DURATION seconds
k6 run -e BASE_URL=http://localhost -e RATE=10 -e DURATION=60 -e BURST=200 tests/load/orders.js
# Afterwards: riders with more than one order. Must print no rows
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < tests/load/double-assignments.sql
```

**Demo video.** `npm run demo -- <url>` (in `web/`) records `docs/media/demo.mp4` and the GIFs
from a running stack, with ffmpeg in Docker. The script's header says how to get the city busy
first.
