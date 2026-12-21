# Backend Guide

Go binary (`backend/`) serving the REST API (`/api`), the static UI, and the
polling engine. Single process: HTTP server + poller + background jobs.
Endpoints are documented in [API.md](API.md); this file covers the internals.

## Layout

```
backend/
  main.go          wiring: config → DB → migrations → poller → services → HTTP
  config/          env-var config (config.go)
  controllers/     HTTP handlers, router, RBAC, throttling, PDF, middleware
  services/        business logic (targets, metrics, incidents, users, ...)
  models/          Postgres/TimescaleDB access + migrations (migrations/*.sql)
  poller/          collection engine: icmp, snmp, script, device, discovery
  snmpoid/         vendor SNMP profiles (mikrotik; oids.json, profile.go)
  scripts/         example_metric.py, olt_cdata/ (OLT collector script)
  tools/snmpdump   SNMP debugging utility
```

## Runtime & configuration

`config/config.go` reads `.env`/environment:

| Var | Default | Purpose |
|-----|---------|---------|
| `HTTP_ADDR` | `:8080` | listen address |
| `DATABASE_HOST/PORT/USERNAME/PASSWORD/NAME` | — | Postgres DSN (`buildDSN`) |
| `POLLER_WORKERS` | 8 | poller worker pool size |
| `MIGRATE_ON_START` | true | run SQL migrations at boot |
| `APP_ENV` | — | `production` requires `JWT_SECRET` |
| `JWT_SECRET` | — | signing key; production refuses to boot without it, dev generates a random one (tokens reset on restart) |
| `AUTH_USERNAME`/`AUTH_PASSWORD` | `admin`/— | seed superadmin account |
| `GEOIP_DB_PATH`, `GEOIP_AUTO_UPDATE`, `GEOIP_UPDATE_INTERVAL`, `IPINFO_TOKEN` | — | GeoIP enrichment of targets |
| `COMPANY_NAME`, `COMPANY_LOGO` | — | publisher branding for PDFs |
| `WEB_DIR` | — | exported Next.js UI dir to serve statically |
| `PROBLEM_RETENTION_DAYS` | 0 | problem-log retention (0 = keep) |

Boot sequence (`main.go:run`): load config → connect pool → migrate → seed
superadmin → resolve JWT secret → start poller goroutine → start GeoIP
auto-update → start problem-retention sweeper (hourly) → serve HTTP with
graceful shutdown (10s).

## Auth & RBAC

- JWT bearer tokens, three roles (`models/users.go`): `superadmin` (full),
  `manager` (no delete), `client` (read-only, pinned to its `corporate_id`).
- Middleware: `controllers/router.go` (`jwtAuth`) + `RequireRole` (`rbac.go`).
- Corporate scoping (`rbac.go:corporateScope`): `client` claims see only
  targets with matching `corporate_id`; NULL-corporate targets are global.
- Login throttling (`login_throttle.go`): per-IP escalating bans after failed
  logins (5 min → 15 min → 60 min → permanent; restart clears).

## Poller

`poller/poller.go`: fixed worker pool, in-memory schedule, `Reload()` on target
CRUD so changes apply without restart. Exposes `Health()` for `/api/monitoring`.

Target kinds (`models/model.go`):

| Kind | Collector | Notes |
|------|-----------|-------|
| `icmp` | `icmp.go` | pings via `probing`, reports latency/loss/jitter |
| `snmp` | `snmp.go` | v2c/v3; vendor profiles (`snmpoid/`), group + interface selection, interface allowlist, host-resources fallback, delta-rate for octet counters (`octetRate`) |
| `script` | `script.go` | runs Python (`pythonBin()`), OLT scripts get credentials via env (`scriptEnv`) |

`device.go` wraps device targets: an ICMP gate runs first (up/down), SNMP/SNMP
enrichment layers on top; OLT script collectors get an ICMP pre-check too
(`wantsIcmpGate`). `problem.go` reports poller failures/resolutions into the
problem log.

Counter baselines for `ifInOctets`/`ifOutOctets` (`p.previous`) live in memory,
so a poll right after process start has nothing to subtract. The engine drops
those samples and schedules one warm-up poll 20 s later (`warmupDelay`), giving
the first 5-minute bucket after a restart a real rate instead of a hole.
The first poll round after start is also spread over at most `startupSpread` (30s)
instead of a full interval, so every target is polled inside the same bucket;
spreading over 300s left late targets 7-8 minutes without a poll.

SNMP discovery: `poller/discovery.go` walks sysDescr/interfaces for the
one-shot `/api/discover` endpoint, suggesting groups per profile
(`groupsFor`).

## Storage (TimescaleDB)

`models/` is a pgx data-access layer; `migrations/` (22 files, embedded) build
the schema:

- `metrics` hypertable; compression policy after 2 days (`00015`).
- Continuous aggregates `metrics_5m` and `metrics_1h` with refresh policies
  (`00016`–`00018`) — `/api/metrics` picks a bucket via `effectiveBucket`.
- Availability computations: per-device uptime with day buckets, flapping and
  cadence logic (`models/availability_*`).
- `problems` table with resolve/purge/stale handling (`models/problems.go`,
  `00021`/`00022`); retention sweeper runs hourly.

## Services

| Service | File | Responsibility |
|---------|------|----------------|
| TargetService | `services/targets.go` | CRUD + validation (`validateKindConfig`, `services/validation.go`), interface removal bookkeeping, GeoIP enrichment, poller reload trigger |
| MetricService | `services/metric_groups.go` | `GroupFor`/`Available()` grouping for the sensor board, display names (`metric_display.go`) |
| IncidentService | `services/incidents.go` | operator RFO incidents + PDF generation |
| ProblemService | `services/problems.go` | problem log ingest/resolve + retention |
| DiscoveryService | `services/discovery.go` | friendly errors around `poller.Discover` |
| OLTCredentialService | `services/olt_credentials.go` | credential CRUD (kinds: `cdata`) |
| PageLayoutService | `services/page_layouts.go` | per-user dashboard widget layouts |
| AuthService / UserService | `services/auth.go`, `users.go` | JWT issuance, user/corporate management, superadmin seeding |
| GeoIP | `services/geoip.go` | MaxMind DB lookup (ASN/country), auto-update loop |

## HTTP extras

- `metrics_middleware.go` (`NewHTTPMetrics`): request counter/error-rate +
  latency metrics, reported via `/api/monitoring`; placed before `jwtAuth`.
- `problem_middleware.go`: records app-level 5xx/panics into the problem log.
- PDF: `traffic_pdf.go` (traffic usage per interface), `incident_pdf.go`
  (one-page RFO), `pdf_brand.go` (company name/logo stamping).
- `respond.go` (`writeJSON`), static fallback keeps unknown `/api` paths as
  JSON 404s (`router.go:staticFallback`).

## Health endpoints

- `GET /healthz` — public liveness.
- `GET /api/monitoring` (superadmin) — server (goroutines, heap, request
  rate), database (reachability, latency, TimescaleDB + hypertable check,
  stats), poller (running, workers, last poll, health).
