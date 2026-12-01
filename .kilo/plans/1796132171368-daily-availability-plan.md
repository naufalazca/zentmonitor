# Daily Device Availability + 5-min Default Poll

## Context
- Poller (`backend/poller/poller.go`): fixed worker pool, per-target `IntervalSeconds`, 1s scheduler tick. Default interval **60s** (`normalize` L291, `New` L54, `trackInterval` L270, `Health` L311/323).
- Availability signal already exists: `icmp.up` (1/0) written every poll by `icmpCollector` (`icmp.go` L96-108). SNMP targets run ICMP base layer first (`device.go`).
- Metrics stored in `metrics` hypertable (`target_id, metric, value, labels, ts`), 1-day chunks, compressed. Never trimmed.
- Current device status derived client-side from `/api/metrics/latest` (`frontend/lib/api.ts` L564).
- Decision: **derive daily availability from existing `metrics` rows** (no new table, no rollup job). **Change default poll interval 60s→300s.**

## Decisions
- Source of truth = `metrics` table, `metric='icmp.up'`, grouped per UTC day.
- Availability% per device/day = `100 * avg(value)` over that day's `icmp.up` samples (value is 1/0, so avg = uptime fraction).
- Default poll interval becomes 300s for **new** targets only (migration default). Existing rows keep their stored 60s.
- Out of scope: new availability table, scheduled rollups, alerting, per-interface availability.

## Tasks (ordered)

1. **Migration `00013_default_interval_300.sql`** (no manual timestamp; goose auto-numbers)
   - `ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 300;`
   - Down: reset to 60.

2. **Poller defaults → 300** in `backend/poller/poller.go`
   - `New()` L54: `p.intervalSecs.Store(300)`.
   - `normalize()` L291: `t.IntervalSeconds = 300`.
   - `trackInterval()` L270: `min = 300`.
   - `Health()` L311: `interval = 300`; L323 threshold floor `2*time.Minute` stays (2×300=10min > 2min, fine).

3. **Model query** `backend/models/metrics.go` — add `DailyAvailability(ctx, corporateID, from, to)`:
   ```sql
   SELECT target_id,
          date_trunc('day', ts) AS day,
          round(avg(value)::numeric, 4) AS up_ratio,
          count(*) AS samples
   FROM metrics
   WHERE metric = 'icmp.up'
     AND ts >= $from AND ts <= $to
     [AND target_id IN (SELECT id FROM targets WHERE corporate_id = $corp::uuid)]
   GROUP BY target_id, day
   ORDER BY day, target_id
   ```
   - Reuse `corporateScope` pattern; cap range with existing `maxRange`.

4. **Service** `backend/services/metrics.go` — `Availability(ctx, corporateID, from, to)` wraps model call; map `up_ratio`→`availability_pct = up_ratio*100`.

5. **Controller + route** `backend/controllers/metrics.go` + `router.go` L80-84:
   - `GET /api/metrics/availability?date=YYYY-MM-DD` (default today UTC; `from=date`, `to=date+1d`).
   - Reuse `parseTime`/`corporateScope`. New handler `availabilityMetrics`.

6. **Frontend** `frontend/lib/api.ts` — `fetchAvailability(date)` → typed `DailyAvailability[]`; optional widget in dashboard. (Confirm UI placement before building widget.)

7. **Tests**
   - `backend/models/metrics_test.go`: insert known icmp.up rows across 2 days, assert per-day ratio + samples.
   - `backend/poller/poller_test.go`: assert `normalize`/`New` default 300.
   - `go test ./...`.

## Risks
- Changing default interval does **not** backfill existing 60s targets — availability for them stays 60s-resolution (finer, acceptable).
- Coarse 300s polls on short outages may miss brief drops; availability is sample-based, documented.
- `avg(value)` assumes only 0/1 rows for `icmp.up`; true by collector contract.

## Validation
- `cd backend && go test ./...`
- Manual: `curl /api/metrics/availability?date=2026-11-30` returns per-device pct.
- Confirm new target created via API gets `interval_seconds=300`.

## Open question
- UI surface for the availability data (new dashboard widget vs dedicated page) — resolve before Task 6.