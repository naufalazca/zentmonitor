# ICMP Poller — Design & Implementation Plan

## Goal
Turn the existing minimal ICMP collector into a first-class, non-SNMP reachability/latency poller with richer metrics, kind-specific validation, readable labels, and onboarding. No raw SNMP involvement.

## Current State (verified)
- `backend/poller/icmp.go`: collector exists. Config `{host, count}`. Emits `icmp.rtt_ms` (AvgRtt) and `icmp.loss_pct`. Uses `pro-bing v0.9.1`, `SetPrivileged(false)` (unprivileged UDP mode), `Timeout=0` (relies on ctx deadline).
- `backend/poller/collector.go`: `KindICMP → icmpCollector{}` already registered.
- `backend/poller/poller.go`: generic worker-pool scheduler; unchanged, per-target timeout enforced.
- `backend/models/model.go`: `KindICMP` exists; `Metric` has `Display`/`DisplayValue` fields.
- `backend/services/targets.go`: `validateKindConfig` only validates SNMP. ICMP config is unvalidated.
- `backend/services/metric_display.go`: no `icmp.*` mappings → labels prettify badly ("Icmp Rtt Ms").
- `backend/migrations/00001_init.sql`: generic `targets.config jsonb`. **No migration needed.**

## Design Decisions (recommended defaults)
1. **Keep generic target model.** ICMP is just a target with `kind="icmp"` and a JSON config. No schema change.
2. **Privileged mode optional, default off.** `privileged:false` keeps zero-cap deployment (UDP mode); `privileged:true` gives real ICMP RTT/loss when `CAP_NET_RAW`/root is available. Document the accuracy caveat.
3. **Emit a stable metric set** (flat names, `icmp.` prefix) so frontend + display mapping is predictable:
   - `icmp.rtt_avg_ms`, `icmp.rtt_min_ms`, `icmp.rtt_max_ms`, `icmp.rtt_stddev_ms`
   - `icmp.jitter_ms` (mean absolute delta between consecutive `Rtts`, 0 when <2 samples)
   - `icmp.loss_pct` (0–100; keep 100 on total failure, not error)
   - `icmp.sent`, `icmp.recv`
   - `icmp.up` (1 if `PacketsRecv>0`, else 0) — availability signal for alerting/UI
4. **Total failure is a metric, not an error.** A host that never replies should still store `loss_pct=100, up=0`. Only config/parse/pinger-construction errors return `error`. (Use a generous internal timeout so `RunWithContext` returns stats.)
5. **Jitter computed in collector** from `stats.Rtts` (pro-bing gives per-packet RTTs). No new dependency.
6. **ICMP config validation** mirrors SNMP: host required, count bounded (1–20), size bounded, interval/timeout already normalized globally.
7. **Scheduling is target-level, not per-second.** `poller.go` ticks every 1s but only dispatches a target when `next[id]` is due; actual cadence = `target.interval_seconds` (default 60). An ICMP poll = one `count`-packet burst. Recommend ICMP `interval_seconds=10` (with `count=4` → 4 pings / 10s) for usable latency series; keep 60 for plain uptime. Expose interval in the ICMP form; do not hardcode.
   - Config is read from DB only at `Run()` start and on `Reload()` (fired by target CRUD in `services/targets.go`); `tmap` is cached in memory, not re-queried each tick. Changing a target's interval does not reset an already-scheduled `next[id]` — new cadence applies after the current next poll. No scheduler change needed.

## Config Schema (`kind="icmp"`)
```json
{
  "host": "1.1.1.1",
  "count": 4,
  "size": 56,
  "privileged": false,
  "ipv6": false,
  "source": "",
  "ttl": 0
}
```
- `host` required (hostname or IP; pro-bing resolves).
- `count` default 4, clamp 1..20.
- `size` default 56, clamp 8..65500.
- `privileged` default false.
- `ipv6`, `source`, `ttl` optional; pass to pro-bing only when set (YAGNI: omit unimplemented fields if pro-bing API unclear; keep host/count/size/privileged first).

## Implementation Tasks (ordered)

1. **Collector rewrite — `backend/poller/icmp.go`**
   - Extend `icmpConfig` with `Size`, `Privileged`, `IPv6`, `Source`, `TTL`.
   - Keep `pinger.Timeout=0`, rely on `ctx`; set `pinger.Size`, `pinger.SetPrivileged(cfg.Privileged)`.
   - Apply optional fields via pro-bing setters guarded by zero-value checks.
   - After run, build metrics from `pinger.Statistics()`:
     - avg/min/max/stddev → `/1e6` ms; guard zero-recv (skip min/max or emit 0).
     - jitter: iterate `stats.Rtts`, mean `|d[i]-d[i-1]|`.
     - `sent=stats.PacketsSent`, `recv=stats.PacketsRecv`, `up`.
   - Return error only for unmarshal/missing host/pinger construction.

2. **ICMP validation — `backend/services/validation.go` + `targets.go`**
   - Add `icmpTargetConfig` + `validateICMPConfig(raw)`.
   - Hook into `validateKindConfig`: `case models.KindICMP: return validateICMPConfig(t.Config)`.
   - Bounds: host non-empty; `count` 1..20; `size` 8..65500.

3. **Display labels — `backend/services/metric_display.go`**
   - Add map entries: `icmp.rtt_avg_ms→"Latency (avg)"`, `rtt_min_ms→"Latency (min)"`, `rtt_max_ms→"Latency (max)"`, `rtt_stddev_ms→"Latency (stddev)"`, `icmp.jitter_ms→"Jitter"`, `icmp.loss_pct→"Packet Loss (%)"`, `icmp.up→"Reachable"`, `icmp.sent→"Packets Sent"`, `icmp.recv→"Packets Received"`.
   - Extend `DisplayValue`: `icmp.up` 1→"Up", 0→"Down".

4. **Frontend `frontend/test_add/index.html` + `onboarding.js` — add ICMP + show its data**
   - `index.html`:
     - Add a kind toggle at top of `#step1`: `<input type="radio" name="kind" value="snmp" checked>` SNMP | `<input ... value="icmp">` ICMP (`.seg` styled row).
     - Wrap existing SNMP fields in `#snmp-fields`; add sibling `#icmp-fields hidden` with: `Nama` (reuse `#name` by moving it outside both), `IP / Hostname` (`#icmp-host`), `Jumlah ping` (`#icmp-count`, default 4, min 1 max 20), `Interval (detik)` (`#icmp-interval`, default 10, min 1). Header subtitle `<small id="kind-sub">SNMP</small>` and `#step1 h2` updated by toggle.
     - Reuse existing `#status`. Step 2/3 unchanged structurally; step 3 already has `#summary`, `#panels`, `#other-wrap`.
   - `onboarding.js`:
     - `state.kind`; radio `change` toggles `#snmp-fields`/`#icmp-fields`, updates subtitle + `#step1 h2` ("1. Koneksi SNMP" / "1. Ping ICMP").
     - `#connect` submit: if `state.kind==="icmp"` call `doCreateICMP(e)` (preventDefault), else existing `doDiscover`.
     - `doCreateICMP`: validate host; `POST /api/targets` body `{name, kind:"icmp", interval_seconds: Number($("#icmp-interval").value)||10, timeout_seconds:10, enabled:true, config:{host, count: Number($("#icmp-count").value)||4, privileged:false}}`; on success set `state.targetId`, `hide("step1")`, `show("step3")`, `startMonitor()`.
     - `startMonitor`/`pollLatest`: make wait text kind-aware ("Menunggu respons ping…" for ICMP vs SNMP firewall hint).
     - `render(metrics)`: detect ICMP with `metrics.some(x => x.metric.startsWith("icmp."))`; if so call `renderICMP(metrics)` and return (skip SNMP summary/panels/interfaces).
     - `renderICMP(list)`: build `m` map; render into `#summary`:
       - **Reachable** card: `m["icmp.up"]` → badge `Up`/`Down` (reuse `.badge up/down`).
       - **Latency** card: `rtt_avg_ms` with sub `min/max`.
       - **Jitter** card: `jitter_ms` (1 decimal, ms).
       - **Packet Loss** bar card (reuse `barCard`, value = `loss_pct`).
       - **Packets** card: `recv / sent`.
       - Handle legacy `icmp.rtt_ms` alias → use as latency if `rtt_avg_ms` absent.
     - Empty `#panels`, select: hide `#other-wrap`/`#iface-wrap` (ICMP has no interfaces); optionally fill `#other` with remaining `icmp.*` via existing `renderOther`.
   - `frontend/test_add/style.css`: add `.seg` / `.seg label` toggle styling; reuse existing card/chips.
   - No new endpoint, no route change; uses existing `POST /api/targets` + `GET /api/metrics/latest`.

5. **Tests**
   - `backend/poller/icmp_test.go`: jitter helper unit test on synthetic `[]time.Duration`; metric-name/availability derivation test.
   - `backend/services/validation_test.go` (or extend): valid/invalid ICMP configs (missing host, count out of range).

## Affected Boundaries
- Poller: collector only; scheduler untouched.
- API: no route change; uses existing target CRUD.
- DB: none.
- Frontend: optional form tab only.

## Risks / Notes
- Unprivileged mode RTT/loss semantics differ from true ICMP (UDP-based). Document in config/README; recommend `privileged:true` in prod container with `CAP_NET_RAW`.
- Windows/dev unprivileged works; privileged may require admin.
- DNS failure surfaces as pinger error → logged as poll failure (acceptable).
- Keep metric names version-stable; renaming later breaks dashboards.

## Validation Plan
- `cd backend && go build ./... && go test ./...`
- Manual backend: create ICMP target to `127.0.0.1` (expect up=1, loss=0, rtt≈0) and to a blackhole IP (expect up=0, loss=100, no error).
- Verify `metric_display` returns friendly labels via existing metrics API.
- Manual frontend (`frontend/test_add/index.html`): switch toggle to ICMP → enter `127.0.0.1` → Tambah → step 3 shows Reachable=Up, Latency≈0ms, Loss=0%, Packets recv/sent; toggling back to SNMP still runs discovery unchanged.
