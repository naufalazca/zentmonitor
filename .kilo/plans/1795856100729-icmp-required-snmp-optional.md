# ICMP Required, SNMP Optional — Implementation Plan

## Goal
Every host-based target always runs ICMP (reachability + latency). SNMP becomes an optional enrichment layered on top, and its failure never blocks ICMP metrics. No DB/schema migration, no new dependency.

## Current state (verified)
- `poller/poller.go` → `pollOne` does `p.collectors[t.Kind]` and runs exactly ONE collector. A `kind:"snmp"` target never pings.
- `poller/collector.go` maps `KindICMP→icmpCollector`, `KindSNMP→snmpCollector`, `KindScript→scriptCollector`.
- `poller/icmp.go` reads top-level `host/count/size/privileged/ipv6/source/ttl` from `config`; defaults count=4, size=56. Emits `icmp.*` and returns `loss=100/up=0` (not error) on dead host.
- Both `frontend/test_add/onboarding.js` and `frontend/test_add/monitor.html` `render()` EARLY-RETURN to the ICMP view when any `icmp.*` metric exists — this hides SNMP cards on a combined target and must change.
- `LatestMetrics` is `DISTINCT ON (metric, labels)` per target → combined `icmp.*` + SNMP metrics for one `target_id` already work (`models/metrics.go:72`).
- `targets.config` is generic `jsonb`; no migration needed (`migrations/00001_init.sql`).

## Decisions
1. **Keep `kind` + flat config.** No config/schema migration. Reuse existing rows and collectors as building blocks.
2. **Always-ping base layer.** For `kind` in {`icmp`,`snmp`}, ICMP always runs on `config.host`. `kind:"icmp"` = ping only (unchanged). `kind:"snmp"` = ping + SNMP.
3. **SNMP optional and non-fatal.** On `kind:"snmp"`, run SNMP in addition. If SNMP fails, still return/store ICMP metrics. Return `error` from the target poll only when NO metrics were produced and at least one collector errored.
4. **`kind:"script"` unchanged** (no host) — out of ICMP scope.
5. **Concurrency.** ICMP and SNMP run concurrently under the single `pollOne` ctx (`timeout_seconds`, default 10s) so both fit; sequential would blow the budget (ICMP ~count s + SNMP timeout).
6. Onboarding wording: `icmp` = "Ping saja", `snmp` = "SNMP (+ping)". Behavior stays; only labels/note.

## Backend tasks (ordered)
1. **`poller/device.go` (new)** — aggregation seam + composite collector:
   - `type collectFn func(context.Context, models.Target) ([]models.Metric, error)`
   - `collectDevice(ctx, t, icmpFn, snmpFn collectFn) ([]models.Metric, error)`:
     - not snmp kind → return `icmpFn(ctx,t)` directly.
     - snmp kind → run `icmpFn` and `snmpFn` concurrently (2 goroutines, separate result vars, `sync.WaitGroup`); merge icmp metrics (if ok) then snmp metrics (if ok).
     - `return nil, err` only when merged length == 0 && ≥1 error; otherwise `return merged, nil` (degraded allowed).
   - `type deviceCollector struct{}`; `Collect` = `collectDevice(ctx, t, icmpCollector{}.Collect, snmpCollector{}.Collect)`.
2. **`poller/collector.go`** — register `deviceCollector{}` for `KindICMP` AND `KindSNMP`; keep `scriptCollector` for `KindScript`. (`poller.go` untouched.)
3. **`services/validation.go` + `services/targets.go`** — for `KindSNMP`, also run `validateICMPConfig(t.Config)` after `validateSNMPConfig` (host present; count/size default 0 → allowed; any explicit count/size still bounded). `KindICMP` path unchanged. This keeps ICMP-layer bounds consistent regardless of kind.
4. **`poller/icmp.go`** — no change required; already decodes top-level fields and tolerates extra SNMP keys. (Optional tuning for snmp targets: they may add `count/size/privileged` at top level; already honored, SNMP ignores them.)

## Frontend tasks (ordered)
5. **`frontend/test_add/onboarding.js`** — change `render(metrics)` to COMPOSE instead of early-return:
   - Split into `icmp` (metric starts `icmp.`), `iface` (`labels.ifIndex` present), `scalars` (rest, non-icmp).
   - Build one `cards[]`: append ICMP cards (extract current `renderICMP` card-building into `icmpCards(list)` returning an array) then SNMP summary cards (make `renderSummary` return `cards[]` instead of writing `#summary`); set `#summary` once.
   - `renderPanels(scalars,…)`, `renderOther(scalars, consumed)`, `renderInterfaces(iface)`. Hide `#iface-wrap` only when no interfaces.
   - If no ICMP metrics, existing SNMP path unchanged.
6. **`frontend/test_add/monitor.html`** — apply the SAME compose change to its inline `render()`/`renderSummary`/ICMP card builder (mirrors onboarding.js).
7. **Onboarding labels (small UX)** — relabel toggle to "Ping saja" / "SNMP (+ping)" and subtitle; no structural form change.

## Failure modes / notes
- ICMP error (config/ctx) but SNMP ok → SNMP metrics stored; target still shows data (degraded). Both fail → poll logged as failed (existing behavior).
- Dead host: `icmp.up=0`, `loss_pct=100` stored; SNMP typically errors; UI shows Down card + no SNMP panels.
- Duplicate `icmp` + `snmp` targets for the same host produce two series — out of scope; recommend deleting the redundant `icmp` target.
- Concurrency shares one ctx; `icmp` self-timeout (`icmp.go` pingTimeout) and `gosnmp.Timeout` both ≤ `timeout_seconds`.
- No schema change, no new deps. Startup burst on reload unchanged.

## Tests / validation
- **`poller/device_test.go`** — table-driven `collectDevice` with stub `icmpFn`/`snmpFn`:
  - icmp ok + snmp ok → merged, nil err.
  - icmp ok + snmp err → icmp metrics only, nil err.
  - icmp err + snmp ok → snmp metrics only, nil err.
  - both err → nil metrics, non-nil err.
  - `kind:"icmp"` → snmpFn not called.
- **`services/validation_test.go`** — snmp config with out-of-range `count` now errors; valid snmp still passes.
- `cd backend && go build ./... && go test ./...`.
- Manual: existing `snmp` target → `/api/metrics/latest?target_id=` returns `icmp.*` + SNMP metrics; `monitor.html` shows Latency card AND SNMP cards. Blackhole host → Down card, SNMP absent, no crash. `icmp`-only and `script` targets unchanged.

## Affected files
- New: `backend/poller/device.go`, `backend/poller/device_test.go`
- Edit: `backend/poller/collector.go`, `backend/services/validation.go`, `backend/services/targets.go`, `backend/services/validation_test.go`, `frontend/test_add/onboarding.js`, `frontend/test_add/monitor.html`
- Unchanged: schema/migrations, `poller/poller.go`, `poller/icmp.go`, `poller/snmp.go`, `services/metric_display.go`

## Out of scope
- Nested `device` config model / single merged kind.
- Deduplicating existing `icmp`+`snmp` target pairs.
- DB migration/backfill.
- ICMP for `script` targets.
