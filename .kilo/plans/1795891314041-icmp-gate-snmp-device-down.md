# Gate SNMP on ICMP Reachability — Implementation Plan

## Goal
For `kind:"snmp"` targets, poll ICMP first. If the host does not reply (dead/unreachable), skip SNMP entirely and surface the device as down in the response. If reachable, run SNMP as before.

## Current state (verified)
- `backend/poller/device.go` `collectDevice` runs ICMP **and** SNMP **concurrently** for `KindSNMP` (two goroutines, `sync.WaitGroup`). SNMP always fires even when the host is dead.
- `backend/poller/icmp.go` `pingMetrics`: dead host returns metrics `icmp.up=0`, `icmp.loss_pct=100`, `PacketsRecv=0`, and **nil error** (self-timeout fires before ctx). So "ICMP failed" is a **metric condition**, not an error.
- `backend/poller/collector.go`: `deviceCollector{}` registered for both `KindICMP` and `KindSNMP`.
- `backend/services/metric_display.go` already renders `icmp.up` → `0:"Down"`, `1:"Up"`; `icmp.loss_pct` label "Packet Loss (%)". The metrics response therefore already shows the device as Down — **no API/response change needed**.

## Decisions
1. **Reachability gate = `icmpErr == nil && icmp.up == 1`.** Any error, or zero replies (`up==0` / 100% loss), counts as "ICMP gagal" → skip SNMP. Partial loss with ≥1 reply (`up==1`) still polls SNMP (host alive, some loss).
2. **Sequential execution** for `KindSNMP` (ICMP then SNMP) — required so the gate can decide before SNMP. ICMP-only (`KindICMP`) path unchanged.
3. **Down shown via existing `icmp.up=0` metric** → "Down" in response/UI. No new `device.status` metric, no schema change. (YAGNI.)
4. Single poll ctx (`timeout_seconds`, default 10s) shared: ICMP runs first with its self-timeout, SNMP gets the remaining budget. Accept reduced SNMP budget on slow pings; note as a risk (see below).

## Implementation tasks (ordered)
1. **`backend/poller/device.go`** — replace the concurrent block in `collectDevice` for `KindSNMP`:
   - Run `icmpFn(ctx, t)` first (sequential).
   - Compute `reachable := icmpErr == nil && hasUp(icmpMs)` where `hasUp` returns true iff an `icmp.up` metric with value `1` is present.
   - If **not** reachable: log warn (`"icmp unreachable — skipping snmp"`), return `icmpMs, icmpErr` directly (no SNMP call). If `icmpMs` is empty and `icmpErr != nil`, return the error (preserves current "nothing produced" failure).
   - If reachable: call `snmpFn(ctx, t)`; merge `icmpMs + snmpMs`. Drop the now-unused `sync`/concurrent machinery.
   - Keep the aggregate error rule: error only when merged is empty and something errored.
2. **`backend/poller/device_test.go`** — update table for the new gate:
   - `snmp both ok` (up=1, snmp ok) → 2 metrics, no err, snmp called.
   - `snmp icmp ok snmp err` (up=1) → icmp only, no err, snmp called.
   - `dead host up=0` (icmp up=0, nil err) → icmp metrics only, **snmp NOT called**, no err.
   - `icmp err` → snmp **NOT called**; nil metrics + err (remove/replace old "snmp snmp only" case that expected snmp to run on icmp error).
   - `icmp kind ping only` → snmp not called.
   - Add helper to build `icmp.up` metrics with value 0/1.

## Failure modes / notes
- Dead host: response returns `icmp.up=0` + `icmp.loss_pct=100` → UI "Down"; no SNMP metrics/series for that cycle. Correct.
- SNMP budget reduced by ping duration under the shared ctx. If regressions appear on slow links, raise `timeout_seconds` per target (config only) — no code change.
- `KindICMP` and `KindScript` behavior unchanged.
- No DB/migration change, no new dependency, no frontend change.

## Validation
- `cd backend && go build ./... && go test ./poller/... ./services/...`.
- Manual: `snmp` target to a blackhole IP → `/api/metrics/latest?target_id=` returns only `icmp.*` (`icmp.up=0`), no SNMP series; `monitor.html` shows Down, no SNMP panels. Live host → `icmp.*` + SNMP metrics both returned.

## Affected files
- Edit: `backend/poller/device.go`, `backend/poller/device_test.go`
- Unchanged: `poller/poller.go`, `poller/icmp.go`, `poller/snmp.go`, `poller/collector.go`, controllers, `services/metric_display.go`, frontend, migrations.

## Out of scope
- New `device.status` metric or status enum ("gangguan" as separate state).
- Distinguishing total outage vs partial loss in the API beyond existing `icmp.up`/`icmp.loss_pct`.
- Schema/migration changes.
