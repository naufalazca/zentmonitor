# Frontend Scaffold Plan (React + shadcn)

Scope: **scaffold folder only** ("cukup build foldernya dulu"). No full feature
implementation yet. Target: turn empty `frontend/` into a running
shadcn/react-router app with baseline folder structure, API client, and types
matching the Go backend. Leave route pages as thin stubs.

## Decisions (locked)

- Stack from given init command: React + TypeScript + Vite + Tailwind + shadcn,
  React Router v7 template, preset `b0`, base `aria`.
- No extra data-fetching lib. React Router `loader`/`action` + a ~10-line poll
  hook cover fetch/poll. `ponytail:` skip TanStack Query; add only if cache
  invalidation across many views becomes painful.
- Charts: use shadcn `chart` component (bundles recharts) — do not add a separate
  chart dep.
- API base via `VITE_API_BASE_URL` (default `http://localhost:8080`).
- Types mirror Go `models` structs exactly (snake_case fields preserved).
- No auth (backend defers it). CORS `*` already open in dev.

## Backend contract (source of truth)

- `GET/POST /api/targets` · `GET/PUT/DELETE /api/targets/{id}`
- `GET /api/metrics?target_id=&metric=&from=&to=&limit=` (RFC3339 times)
- `GET /api/metrics/latest?target_id=`
- `POST /api/discover` (SNMP one-shot; always HTTP 200, `{ok:false,error,hint}` on failure)
- Errors: `{"error": "..."}` (non-2xx). Discovery uses `ok` flag, not status.

Go struct shapes:
- `Target{id,name,kind,config(RawMessage),interval_seconds,timeout_seconds,enabled,created_at}`; `kind` ∈ `icmp|snmp|script`.
- `Metric{target_id,metric,display?,display_value?,value,labels?,ts}`.
- `DiscoveryRequest{host,port,version,community,profile,timeout_seconds}`.
- `DiscoverResponse{ok,error?,hint?,sys?,vendor?,profile?,groups?,interfaces?}`.

## Tasks (ordered)

1. **Init scaffold** — run in `frontend/`:
   ```
   npx shadcn@latest init --preset b0 --base aria --template react-router
   ```
   If preset `b0`/`aria` is rejected by the CLI version, use plain
   `npx shadcn@latest init --template react-router` and record the deviation in
   the PR/commit note. Verify `package.json`, `components.json`, `vite.config`,
   `src/` generated; `npm install` succeeds.
   *(No package.json/config exists today; frontend/ is empty.)*

2. **Env** — add `frontend/.env.example` with `VITE_API_BASE_URL=http://localhost:8080`.
   Copy to `.env.local` locally (gitignore already root-level; confirm `.env.local` ignored).

3. **Types** — `src/types/api.ts`: `TargetKind`, `Target`, `Metric`,
   `DiscoveryRequest`, `DiscoverResponse`, `ApiError`. Snake_case fields verbatim.

4. **API client** — `src/lib/api.ts`: `apiFetch<T>()` wrapper (base URL from env,
   JSON, throws typed `ApiError` on non-2xx) + thin helpers:
   `targets.list/get/create/update/remove`, `metrics.query/latest`, `discovery.run`.

5. **Format/util** — `src/lib/format.ts`: RFC3339 time, value (with unit), duration.

6. **Folder skeleton** (feature-first):
   ```
   src/
     components/ui/        # shadcn-generated (don't hand-edit)
     components/           # AppShell.tsx, StatusBadge.tsx, EmptyState.tsx
     lib/                  # api.ts, format.ts
     types/                # api.ts
     features/
       targets/            # api re-export, TargetForm.tsx (kind switch stub)
       metrics/            # MetricsChart.tsx (shadcn chart stub), LatestTable.tsx
       discovery/          # DiscoverForm.tsx stub
     routes/
       dashboard.tsx  targets.tsx  targets._index.tsx  targets.new.tsx
       targets.$id.tsx  discover.tsx
     root.tsx  routes.ts
   ```
   Wire `routes.ts` to the stub routes; each page renders a heading + `<EmptyState/>`.
   `AppShell` = sidebar/topbar nav to Dashboard / Targets / Discover.

7. **Target form shape (stub)** — `TargetForm.tsx` renders dynamic config fields
   per `kind` (icmp: host,count · snmp: host,port,version,community,profile,oids ·
   script: path,args,env). Submit wired to api helper but table/detail views stay stubs.

8. **Verify** — `npm run build` passes; `npm run dev` serves shell; nav renders
   all stub routes. Optional smoke: dev server hits `GET /healthz` via
   `apiFetch` on Dashboard to prove env wiring.

## Out of scope (defer)

- Full CRUD UX, charts rendered, discovery result view, alerts/auth.
- Live polling cadence (add poll hook when Dashboard real data lands).
- Production deploy config for the SPA.

## Risks

- Preset `b0` + base `aria` may be unsupported on installed shadcn CLI → fallback
  step in Task 1. Confirm `npx shadcn@latest --version` first.
- React Router v7 template mode differs (framework vs library); keep to whatever
  the template generates — do not mix loader APIs across modes.

## Validation checklist

- [ ] `frontend/` has app that `npm run build` clean.
- [ ] `.env.example` present; `.env.local` gitignored.
- [ ] `src/types/api.ts` fields match Go JSON tags.
- [ ] `routes.ts` resolves all stub routes, no runtime error.
- [ ] API base override works via env.
