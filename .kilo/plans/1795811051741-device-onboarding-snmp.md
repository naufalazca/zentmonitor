# Plan: Device Onboarding (SNMP discover → select groups → poll)

## Goal
Add-device wizard: user submits SNMP device → system runs one-shot discovery → user picks poll groups (CPU, Memory, Interfaces + health, System auto) → create target → poller collects first data → dashboard shows "waiting 1–5 min" until metrics exist, then monitors.

## Scope / decisions
- SNMP versions: **v1 and v2c only**. v3 explicitly out of scope (user confirmed). UI must not offer usable v3.
- Router type: MikroTik supported now (auto-detected via `sysObjectID`; manual override allowed).
- Poll groups: `system` (auto, always on), `cpu`, `memory`, `interfaces` (with selected ifIndex list), `health` (temps/fan/psu/gauge/rx-power).
- **No DB migration.** Selection lives inside existing `targets.config` jsonb (`groups`, `interfaces`). Do NOT add a migration.
- Discovery failures must return HTTP 200 `{ok:false, error, hint}` — never a 5xx. Explain (SNMP disabled, wrong community, firewall UDP/161, host unreachable → ping).

## Existing architecture (confirmed)
- `targets` table: `kind` = `icmp|snmp|script`, `config jsonb`. `models/targets.go`, `services/targets.go`, `controllers/targets.go`.
- SNMP collector: `poller/snmp.go` (`snmpConfig{host,port,version,community,profile,oids}`); profiles embedded via `snmpoid/profile.go` + `snmpoid/mikrotik/profile.json`. Profile already emits CPU/mem/disk (hostResources), sysUpTime, `if*` walks, temps/fan/psu, and `mtxrGauge` table (rx power etc).
- Poller reloads on target CRUD (`TargetService` → `p.Reload`). Metrics read via `GET /api/metrics/latest?target_id=`.
- Router `controllers/router.go`; wiring `main.go`.
- CORS already open for dev.

## Backend changes

### 1. Profiles carry groups — `backend/snmpoid/profile.go`, `backend/snmpoid/mikrotik/profile.json`
- Add `Group string \`json:"group,omitempty"\`` to `Metric` and `Table`.
- Tag MikroTik metrics/tables:
  - `system`: `sysUpTime`; add `sysName` (`1.3.6.1.2.1.1.5.0`), `sysDescr` (`1.3.6.1.2.1.1.1.0`).
  - `interfaces`: all `if*` walk metrics.
  - `health`: `mtxrHl*` temps/freq/psu/fan + `mtxrGauge` table.
  - (`cpu`/`memory` come from hostResources; disk stays under `memory`.)
- Add `func DetectProfile(sysOID string) (string, bool)` matching `Profile.Detect` prefixes (with trailing-dot-safe prefix compare).

### 2. Collector selection — `backend/poller/snmp.go`
- Extend `snmpConfig`:
  ```go
  Groups     []string `json:"groups,omitempty"`     // system,cpu,memory,interfaces,health; empty = all
  Interfaces []string `json:"interfaces,omitempty"` // ifIndex allowlist; empty = all
  ```
- Build `groupSet`. Filter profile `specs`/`tables` by `Metric.Group`/`Table.Group`. Explicit `OIDs` always included.
- hostResources: post-filter emitted metrics — `hrProcessorLoad`→cpu; `hrMemory*`/`hrDisk*`→memory; skip groups not selected.
- Interface filtering: pass selection into `collectSpecs`; for `if*` walk metrics, skip rows whose `ifIndex` not in `Interfaces` set. Keep backward compat when both fields empty (current behavior).

### 3. Discovery — `backend/poller/discovery.go` (new)
`func Discover(ctx, cfg snmpConfig) (DiscoveryResult, error)` reusing gosnmp (same version parse; v3 → error):
- Scalars: `sysDescr.0`, `sysObjectID.0`, `sysName.0`, `sysUpTime.0`.
- Walk interfaces: `ifIndex`, `ifDescr`, `ifName` (fallback ifDescr), `ifType`, `ifSpeed`, `ifOperStatus` → list `{index,name,descr,type,speed,oper_status}`.
- `vendor,_ := snmpoid.DetectProfile(objectID)`; `profile` = vendor if known else "".
- `groups`: always `system`; add `interfaces`; if profile has hostResources → `cpu`,`memory`; if profile has health metrics/table → `health`.
- Return identity + interfaces + groups + vendor/profile.

### 4. Service + controller
- `backend/services/discovery.go` (new): `DiscoveryService{...}.Discover(req)` → calls `poller.Discover`; maps gosnmp errors to friendly `{error,hint}` (timeout/no response → SNMP off/community/firewall UDP161/ping; bad community → "cek community & v1/v2c"; unknown profile → list profiles). Never returns 5xx.
- `backend/controllers/discovery.go` (new): `POST /api/discover` → 200 `{ok:true, ...}` or 200 `{ok:false, error, hint}`.
- `controllers/router.go`: add `Discovery *services.DiscoveryService` to `Server`, route `r.Post("/discover", s.discover)`.
- `main.go`: build `services.NewDiscoveryService()`, pass into `controllers.Server`.

### 5. Validation — `backend/services/validation.go`, `services/targets.go`
- Add `validateSNMPConfig(cfg)`: `host` required; `version ∈ {"1","2c"}`; `community` required; `groups` ⊆ known set; `interfaces` entries numeric.
- Call it in `TargetService.Create`/`Update` when `kind == snmp` (unmarshal config first).

### 6. Tests
- `poller`: group filter drops unselected metrics; interface filter keeps only allowed ifIndex; empty selection = all.
- `snmpoid`: `DetectProfile` prefix match.
- `services`: discovery error→hint mapping (unit test of pure mapper).

## API contract (freeze for frontend)
`POST /api/discover`
```json
// req
{"host":"192.168.1.1","port":161,"version":"2c","community":"public","profile":""}
// ok
{"ok":true,"sys":{"name":"...","descr":"...","uptime_ticks":0,"object_id":"..."},
 "vendor":"mikrotik","profile":"mikrotik",
 "groups":["system","interfaces","cpu","memory","health"],
 "interfaces":[{"index":"1","name":"ether1","descr":"...","type":6,"speed":1000000000,"oper_status":1}]}
// fail
{"ok":false,"error":"snmp timeout","hint":"Pastikan SNMP aktif, community benar, firewall UDP/161 terbuka, dan device bisa di-ping."}
```
`POST /api/targets`
```json
{"name":"Core-RTR","kind":"snmp","interval_seconds":60,"timeout_seconds":10,"enabled":true,
 "config":{"host":"192.168.1.1","port":161,"version":"2c","community":"public",
           "profile":"mikrotik","groups":["system","cpu","memory","interfaces","health"],
           "interfaces":["1","2","sfp-sfpplus1"]}}
```

## Frontend example (temporary) — `frontend/test_add/`
New files: `index.html`, `onboarding.js`, `style.css`. Standalone (CORS already allows). Base URL input like `app.js` (`localStorage zent_base`).
- **Step 1 — Add device:** name, IP/host, version select (`v2c` default, `v1`; **no v3**), community, router type (`auto` default / `mikrotik`). Submit → `POST /api/discover`.
- **Step 2 — Discovery result:**
  - `ok:false` → show `error` + `hint` (ping/setting SNMP), "Coba lagi". No target created.
  - `ok:true` → show identity/vendor. Render group checkboxes: `system` checked+disabled (auto); `cpu`, `memory`, `health`; `interfaces` → when checked, list interface rows (name/descr/status) with per-interface checkboxes (default all up).
- **Step 3 — Finish:** `POST /api/targets` with config above → switch to monitoring view for new target.
- **Monitoring wait:** poll `GET /api/metrics/latest?target_id=…` every 5s. Empty → banner "Devices sedang mengambil data, mohon tunggu 1–5 menit…" (retry up to ~120s, then "belum ada data, cek setting SNMP / community"). Non-empty → render simple cards (reuse patterns/copy helpers from `frontend/app.js`).

## Ordered tasks
1. `snmpoid`: add `Group`, tag MikroTik profile, add `DetectProfile`, unit test.
2. `poller/snmp.go`: `groups`+`interfaces` in config, filter specs/tables/hostResources/interfaces, tests.
3. `poller/discovery.go`: `Discover` (identity + interfaces + groups + vendor).
4. `services/discovery.go` + error→hint mapper + test; `validation.go` `validateSNMPConfig`; wire into `TargetService` CRUD.
5. `controllers/discovery.go` + route; wire `Server`/`main.go`.
6. `frontend/test_add/` wizard (3 steps + waiting state).
7. Manual verify end-to-end; then `graphify update .`.

## Validation / acceptance
- Add MikroTik with correct community → discovery returns vendor `mikrotik`, interface list, groups; can create target; metrics appear within one interval; dashboard shows waiting banner then data.
- Wrong community / SNMP off / wrong IP → discovery `ok:false` with actionable hint; **no** target created; API never 5xx.
- Selecting only `system`+`cpu` → non-selected groups produce no metrics; interface selection limits `if*` metrics to chosen ifIndex.
- Empty `groups`/`interfaces` (legacy targets) keep current all-metrics behavior.
- `go test ./...` passes.

## Risks / notes
- Discovery walk adds latency (per interface column); use target timeout; acceptable for onboarding.
- `mtxrGauge` names are device-supplied (rx-power rows appear under `health`).
- v3 intentionally excluded — do not scaffold v3 fields.
- No migration; if a schema change is ever needed, generate via project migration tooling — never a manual timestamp.
