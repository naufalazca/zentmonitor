# ZentMonitor

Data-monitoring poller + REST backend + web UI. One Go binary runs an
in-process poller (ICMP / SNMP / Python-script collectors) and serves both the
HTTP API and the statically exported Next.js frontend from a single origin.
Auth is per-user JWT with three roles (`superadmin`, `manager`, `client`);
`client` users only see devices in their own corporate.

## Layout

Monorepo. Each app is self-contained (its own manifest/env); the repo root only
groups them.

```
go.mod / go.sum / .env        -> live inside backend/ (not root)
backend/
  go.mod  go.sum  .env(.example)
  main.go                entrypoint (API + poller in one process)
  config/                env config loader only
  models/                table structs + DB access (pool, migrations, queries)
  services/              business logic between controllers and models
  controllers/           chi router + HTTP handlers (the "brain")
  poller/                scheduler + worker pool + collectors (icmp/snmp/script)
  snmpoid/               per-vendor SNMP OID profiles (mikrotik/, ...)
  migrations/            goose SQL (embedded)
  scripts/               example Python collector
  tools/snmpdump/        SNMP walk/debug helper
frontend/                Next.js app (static export, served by the Go binary)
deployments/             docker-compose + Dockerfile
```

Layering (explicit MVC, no view since this is a JSON backend):

```
request → controllers → services → models → Postgres
poller (background) → models → Postgres
```

- `config` only loads env vars.
- `models` maps tables to structs and owns all SQL (pool init + goose migrations live here too).
- `services` holds business logic (validation, defaults, poller-reload trigger).
- `controllers` parse HTTP, call services, write JSON.
- `view` is omitted: responses are rendered inline by controllers.

## Run locally

```bash
cd backend
cp .env.example .env            # edit DATABASE_* vars
go build ./...
go run .
```

Requires Go 1.26+ (goose v3 pulls a newer toolchain; Go fetches it automatically).
Migrations run on start when `MIGRATE_ON_START=true`. Run from `backend/` so the
module and `.env` resolve there.

## Config

The DSN is assembled from individual vars (no hand-written URL needed):

| Var | Default | Notes |
|-----|---------|-------|
| `DATABASE_HOST` | `127.0.0.1` | |
| `DATABASE_PORT` | `5432` | |
| `DATABASE_USERNAME` | — | |
| `DATABASE_PASSWORD` | — | |
| `DATABASE_NAME` | — | |
| `DATABASE_SSL_MODE` | `false` | `true` → `sslmode=require` |
| `HTTP_ADDR` | `:8080` | |
| `POLLER_WORKERS` | `8` | |
| `MIGRATE_ON_START` | `true` | |
| `WEB_DIR` | — | dir of exported UI to serve; empty disables static serving |
| `APP_ENV` | — | set to `production` to require `JWT_SECRET`; dev may leave it empty |
| `JWT_SECRET` | — | signs login tokens; required when `APP_ENV=production` (dev falls back to a random secret that resets sessions on restart) |
| `AUTH_USERNAME` | `admin` | username of the first superadmin, seeded only when the users table is empty |
| `AUTH_PASSWORD` | — | password of the seeded superadmin; change after first login |

## Docker

One image ships the backend and the exported frontend. The Go binary serves the
UI at `/`, the API at `/api`, and the healthcheck at `/healthz` on the same port.

Compose reads `deployments/.env` from the current directory, so run from
`deployments/`:

```bash
cd deployments
cp .env.example .env   # edit DB_PASSWORD, AUTH_*, JWT_SECRET dll
docker compose up -d --build
curl localhost:8080/healthz
```

Compose fails to start when `DB_PASSWORD`, `AUTH_USERNAME` or `AUTH_PASSWORD` is
unset (fail-fast `:?` interpolation). The bundled compose sets `APP_ENV=production`,
so the server also refuses to start without `JWT_SECRET`. The `AUTH_*` pair only
seeds the first superadmin; manage further users via `/api/users`.

Production: set `SERVER_IMAGE` to the GHCR image, then `docker compose pull &&
docker compose up -d` (still inside `deployments/`).

### NetBird (opt-in)

Default mode uses the Compose `backend` network. To let the poller's outbound
traffic reach a remote subnet through a NetBird routing peer, add the optional
override. Both settings live in `deployments/.env`:

```dotenv
NETBIRD=true
COMPOSE_PROFILES=netbird
COMPOSE_FILE=docker-compose.yaml:docker-compose.netbird.yaml
NETBIRD_SETUP_KEY=<setup key from NetBird dashboard>
# NETBIRD_MANAGEMENT_URL=https://api.example.com:443   # empty = NetBird Cloud
```

Then the usual `docker compose up -d`. `NETBIRD` is a human-facing marker only;
Compose actually reads `COMPOSE_PROFILES` and `COMPOSE_FILE`. Revert all three
to `false` / empty to go back.

In this mode only an extra `zentmonitor-netbird` container is added, running on
the host network so it installs the NetBird routes on the host. The app is
unchanged: `server` and `timescaledb` stay on the bridge network, so the UI/API
is still published on `${HTTP_PORT}` and Postgres on `127.0.0.1:${DB_HOST_PORT}`.
Outbound traffic from `server` goes bridge → host → NetBird route; this relies on
the host forwarding packets (normally on because Docker enables `ip_forward`).

Notes: requires a working `/dev/net/tun` on the host (inside Proxmox LXC, expose
it via the LXC config first), Linux host only (Docker Desktop on macOS/Windows is
not equivalent), and the NetBird peer itself does inbound/routing only if you add
dashboard policy. The setup key is single-use; the enrolled identity persists in
the `netbird-client` volume — do not delete it without generating a new key. In
the NetBird dashboard add a network for the target subnet and a policy allowing
this peer to the ports the poller uses; ICMP needs its own allow rule, so a failed
`ping` does not mean the route is down.

The frontend calls the API same-origin by default. `NEXT_PUBLIC_API_BASE_URL` is
a build-time value baked into the image: empty (default) means relative `/api`,
so changing it requires rebuilding the image.

DB tidak diekspos publik; untuk admin/psql akses lewat `127.0.0.1:5433`
(SSH tunnel). Detail production (aaPanel, retention, backup) lihat
`notes/backend/timescaledb-not-installed-in-development.md`.

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/healthz` | liveness (public) |
| POST | `/api/login` | exchange `{username,password}` for a JWT (200 / 401) |
| GET/POST | `/api/targets` | list / create targets (create: superadmin, manager) |
| GET/PUT/DELETE | `/api/targets/{id}` | read / update (superadmin, manager) / delete (superadmin) |
| GET | `/api/metrics?target_id=&metric=&from=&to=&limit=&bucket_seconds=` | time-series (RFC3339 times; `bucket_seconds` 60/300/600, response header `X-Effective-Bucket-Seconds` reports the bucket actually used) |
| GET | `/api/metrics/latest?target_id=` | latest value per metric |
| GET | `/api/monitoring` | server/database/poller health snapshot (always 200) |
| GET/POST | `/api/olt-credentials` | list / create OLT credentials (superadmin, manager) |
| GET/PUT/DELETE | `/api/olt-credentials/{id}` | read / update / delete (delete: superadmin) |
| GET/POST/DELETE | `/api/users` | user management (superadmin only) |
| GET/POST/DELETE | `/api/corporates` | corporate management (superadmin only) |

Every `/api` route except `/api/login` requires `Authorization: Bearer <token>`;
`/healthz` and the static UI stay public. Roles: `superadmin` (full access),
`manager` (create/read/update, no delete), `client` (read-only, scoped to its
`corporate_id`). The browser stores the token in `sessionStorage` and sends it on
every API call.

```bash
curl -i localhost:8080/api/targets                                   # 401
TOKEN=$(curl -s -X POST localhost:8080/api/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"change-me"}' | jq -r .token)
curl -H "Authorization: Bearer $TOKEN" localhost:8080/api/targets    # 200
```

Create an ICMP target.

```bash
curl -u admin:change-me -X POST localhost:8080/api/targets -H 'Content-Type: application/json' -d '{
  "name":"loopback","kind":"icmp","config":{"host":"127.0.0.1","count":4},
  "interval_seconds":5,"timeout_seconds":5
}'
```

Script target (uses `scripts/example_metric.py`):

```json
{"name":"example","kind":"script","config":{"path":"scripts/example_metric.py"},"interval_seconds":10}
```

SNMP target (v2c, generic OIDs):

```json
{"name":"lab","kind":"snmp","config":{
  "host":"10.0.0.1","port":161,"version":"2c","community":"public",
  "oids":[{"name":"sysUpTime","oid":"1.3.6.1.2.1.1.3.0"}]
}}
```

## Collectors

- **icmp** — `config: {host, count}` → `icmp.rtt_ms`, `icmp.loss_pct`. Runs in
  pro-bing unprivileged (UDP) mode so it does not need `CAP_NET_RAW`/admin.
  On Windows raw ICMP needs elevated privileges; the unprivileged default avoids
  that.
- **snmp** — `config: {host, port, version, community, profile?, oids?}`.
  v1/v2c supported; v3 not yet. Either give explicit `oids:[{name,oid}]`, or set
  `profile` (e.g. `"mikrotik"`) to use a per-vendor OID set from
  `backend/snmpoid/<vendor>/profile.json`. Profile entries with `walk:true`
  emit one metric per interface index (label `ifIndex`). Each vendor's `.mib`
  is kept next to its profile for reference; the poller does not parse raw
  ASN.1.
- **script** — `config: {path, args:[], env:{}, credential_id?}`. Runs
  `python <path> ...` (override interpreter with `PYTHON_BIN`). Must print
  `{"metrics":[{"metric":..,"value":..,"labels":{..}}]}` to stdout.

### OLT C-DATA

`scripts/olt_cdata/cdata.py` scrapes a C-DATA OLT. Host/login live in the
`olt_credentials` table (managed on the `/credentials` page or the
`/api/olt-credentials` API). A script target points at one record via
`config.credential_id`; the poller reads it each poll and injects it into the
subprocess as env (`OLT_HOST`, `OLT_PORT`, `OLT_USER`, `OLT_PASS`), overriding
any `config.env` with the same keys. `OLT_TIMEOUT` (default 10s) bounds a single
HTTP call and must stay below the target's `timeout_seconds`.

Create a credential, then a target:

```bash
curl -u admin:change-me -X POST localhost:8080/api/olt-credentials \
  -H 'Content-Type: application/json' \
  -d '{"name":"olt-1","host":"160.25.54.18","port":1005,"username":"hermes","password":"hermes"}'

curl -u admin:change-me -X POST localhost:8080/api/targets \
  -H 'Content-Type: application/json' -d '{
  "name":"OLT-CDATA","kind":"script",
  "config":{"path":"/scripts/olt_cdata/cdata.py","credential_id":"<uuid>"},
  "interval_seconds":360,"timeout_seconds":300
}'
```

Use `timeout_seconds` well above `OLT_TIMEOUT`: the ONU/optical lists paginate
(50 rows per page) so a large OLT needs many calls. Emitted metrics:
`olt_cdata_total_onu`, `olt_cdata_registered_onu`, `olt_cdata_online_onu`,
`olt_cdata_active_onu`, `olt_cdata_onu_alarm`, `olt_cdata_alarms_active`,
`olt_cdata_cpu_pct`, `olt_cdata_ram_pct`, `olt_cdata_temp_c`,
`olt_cdata_uptime_s`, `olt_cdata_pon_online` / `olt_cdata_pon_total` (label
`pon_id`), `olt_cdata_onu_rx_power_dbm` (labels `pon_id`, `onu_id`, `onu_name`).

Passwords are stored as plaintext (same trust model as the SNMP community
string) and are never returned by the API. The Python client connects directly
to the OLT, not to the database.

## Notes / TODO

- Retention/compression policies and alerting are deferred. Auth is per-user JWT
  with three RBAC roles; there is no password-change endpoint yet (rotate a
  user by deleting and re-creating it).
- The frontend is a static export; switching to SSR/server actions means a
  different runtime (e.g. a separate standalone server) instead of this binary.
- `metrics` becomes a TimescaleDB hypertable when the extension is available;
  otherwise it stays a plain Postgres table (same migration works on both).
- `/api/monitoring` (UI at `/monitoring`) reports HTTP/runtime load, request and
  error rates, database health and poller freshness. Metrics are in-memory and
  reset on restart. It always answers 200 with `status: "ok" | "degraded"`; the
  poller is degraded until it has completed a poll and whenever no target has
  polled within `max(2×interval, 2m)`.
- Migration files use a sequential prefix (`00001_...`); add new ones with
  `goose create <name> sql` if the goose CLI is installed, or follow the same
  numbering.
