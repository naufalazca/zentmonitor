# ZentMonitor architecture

Monorepo: a single Go binary (backend) serves the REST API (`/api`), runs the
in-process poller, and statically serves the exported Next.js frontend from one
origin. `go.mod` / `go.sum` / `.env` live inside `backend/`; run backend
commands from `backend/`.

```
request → controllers → services → models → Postgres (TimescaleDB optional)
poller (background) → models → Postgres
```

## Backend (Go, module `zentmonitor`, single binary)

| Dir | Purpose |
|-----|---------|
| `main.go` | Wiring: config → DB pool → migrations → seed superadmin → poller → GeoIP → problem retention → HTTP server with graceful shutdown |
| `config/` | Env-var loader (`config.go`). Assembles PG DSN from `DATABASE_*` vars; `.env` fallback via `loadDotEnv`; production requires `JWT_SECRET` |
| `controllers/` | chi router + HTTP handlers, flat, one file per domain. `router.go` (`NewRouter`) registers all `/api` routes, RBAC (`RequireRole`), JWT auth, rate limiting, CORS, static fallback. PDF handlers only; rendering lives in `services/pdf/` |
| `services/` | Business logic between controllers and models: targets, metrics, incidents, users, auth, discovery, OLT credentials, vendors, page layouts, problems, GeoIP, R2 storage |
| `services/pdf/` | PDF document rendering + tests: `brand.go`, `incident.go` (RFO report), `traffic.go` (traffic report). Controllers build report structs and call `pdf.BuildIncident` / `pdf.BuildTraffic` |
| `models/` | pgx data-access layer: DB pool, query structs, migration runner (`Migrate`), TimescaleDB hypertable + continuous aggregates, availability/cadence math |
| `migrations/` | Embedded goose SQL, numbered sequentially (`00001_init.sql` …). Applied at boot when `MIGRATE_ON_START=true`; add new ones with `goose create <name> sql` |
| `poller/` | Collection engine: worker pool, in-memory schedule, `Reload()` on target CRUD, ICMP/SNMP/script collectors, device gating, problem log, discovery |
| `snmpoid/` | Per-vendor SNMP profiles (`mikrotik/`), shared `oids.json`, `profile.go` |
| `scripts/` | Manual helper Python collectors (`example_metric.py`, `olt_cdata/`). Copied into the Docker image by `deployments/Dockerfile` — do not move |
| `tools/snmpdump/` | Manual SNMP walk/debug helper |

Frontend is served statically: Go reads `WEB_DIR` (the Next.js `out/` export)
and falls back to `index.html` for non-API paths.

## Frontend (Next.js App Router, static export, alias `@/*` -> frontend root)

| Dir | Purpose |
|-----|---------|
| `app/` | Thin route wrappers only (`layout.tsx`, `page.tsx`, per-route folders) |
| `components/ui/` | shadcn primitives (button, input, dialog, …) |
| `components/layout/` | App shell: sidebar, header, page-layout, auth-guard, theme-provider |
| `components/features/<feature>/` | Feature-owned components (sensors, dashboard, devices, incidents, availability, monitoring, vendors, credentials, users) |
| `lib/api/` | API client split per domain (`auth.ts`, `targets.ts`, `incidents.ts`, `metrics.ts`, …). `index.ts` re-exports all symbols so `@/lib/api` imports keep working |
| `lib/datetime.ts` | Date input helpers |
| `hooks/` | Shared hooks (`use-session.ts`) |
| `scripts/` | Runnable check/test scripts (*.check.mjs, *.test.mjs); use relative imports so they run with plain `node` |

## Conventions

- Folder name = domain/route name; same domain across layers (incidents:
  `app/incidents`, `components/features/incidents`, `lib/api/incidents.ts`,
  `controllers/incidents.go`, `services/incidents.go`, `models/incidents.go`).
- One file = one responsibility; avoid giant files; file name describes content.
- Feature folders self-contained; cross-feature imports only via shared `lib/`
  or `components/ui/`.
- No barrel files hiding symbol origin (except `lib/api` index re-exports if present).
- Naming: kebab-case `.ts`/`.tsx`, snake_case `.go`, suffixes
  `*-dialog.tsx`, `*-form.tsx`, `use-*.ts`, `*-utils.ts`, tests next to source
  (`*_test.go`).
- Do not rename routes/URLs; `deployments/Dockerfile` depends on
  `backend/scripts` path and frontend build output; migrations numbered
  sequentially.

## Verification

Backend: `go build ./... && go vet ./... && go test ./...`
Frontend: `npm run typecheck && npm run lint && npm run build`
After structural changes: `graphify update .` from repo root.
