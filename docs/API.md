# API Reference

REST API served by the Go binary on the same origin as the UI (`/api`). Auth is
per-user JWT with three roles: `superadmin` (full access), `manager`
(create/read/update, no delete), `client` (read-only, scoped to its
`corporate_id`).

## Auth

Every `/api` route except `/api/login` and `/api/settings/logo` requires
`Authorization: Bearer <token>`; `/healthz` and the static UI stay public. The
browser stores the token in `sessionStorage` and sends it on every API call.

```bash
curl -i localhost:8080/api/targets                                   # 401
TOKEN=$(curl -s -X POST localhost:8080/api/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"change-me"}' | jq -r .token)
curl -H "Authorization: Bearer $TOKEN" localhost:8080/api/targets    # 200
```

Only `Bearer` is accepted; `-u admin:pass` (Basic) returns 401. Failed logins
are rate-limited per client IP: 3 failures → 5 min ban, then 15 min, then
60 min, then permanent (cleared by a restart).

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/healthz` | liveness (public) |
| POST | `/api/login` | exchange `{username,password}` for a JWT (200 / 401) |
| GET/POST | `/api/targets` | list / create targets (create: superadmin, manager) |
| GET/PUT/DELETE | `/api/targets/{id}` | read / update (superadmin, manager) / delete (superadmin) |
| GET | `/api/metrics?target_id=&metric=&from=&to=&limit=&bucket_seconds=` | time-series as `{points, stats}` (RFC3339 times; `bucket_seconds` 300/600/3600/7200/10800 (minimum 5 minutes; default 300), response header `X-Effective-Bucket-Seconds` reports the bucket actually used; `target_id` required unless the caller is a corporate-scoped client) |
| GET | `/api/metrics/latest?target_id=` | latest value per metric |
| GET | `/api/metrics/available?target_id=` | metrics grouped for the sensor board (system/cpu/memory/interfaces/interface-health/health/olt/other) |
| GET | `/api/metrics/availability?from=&to=&tz=` | per-device uptime breakdown (max 32 days, clamped to now; `tz` IANA zone for day buckets) |
| GET | `/api/metrics/traffic.pdf?target_id=&from=&to=&interfaces=&tz=` | traffic usage PDF (download/upload bytes per interface over the window; `interfaces` is a CSV of ifIndex values, empty = all) |
| GET | `/api/monitoring` | server/database/poller health snapshot (always 200; superadmin only) |
| GET/POST | `/api/olt-credentials` | list / create OLT credentials (superadmin, manager) |
| GET/PUT/DELETE | `/api/olt-credentials/{id}` | read / update / delete (delete: superadmin) |
| GET | `/api/sla?from=&to=&tz=` | per-device SLA verdicts for the period (max 32 days, clamped to now; `tz` IANA zone for day buckets; superadmin, manager) |
| GET | `/api/incidents?from=&to=` | incidents overlapping the window (superadmin, manager) |
| POST | `/api/incidents` | create an operator RFO incident (superadmin, manager) |
| PUT | `/api/incidents/{id}` | update times/RFO, including closing an ongoing outage (superadmin, manager) |
| GET | `/api/incidents/{id}/pdf?tz=` | one-page RFO report PDF (superadmin, manager) |
| GET | `/api/problems?source=&severity=&status=&target_id=&from=&to=&limit=&offset=` | problem-only log: poller failures + app 5xx/panics (superadmin, manager; default limit 25, max 100; `status` filter includes open counts as `open_poller`/`open_app`) |
| GET | `/api/settings/company` | publisher name + logo availability |
| POST | `/api/settings/logo` | upload PNG/JPEG logo, max 5 MB (superadmin) |
| GET/PUT | `/api/page-layouts/{page}` | per-user widget layout for `dashboard` (superadmin may pass `?user_id=`; save is superadmin only) |
| POST | `/api/discover` | one-shot SNMP discovery (superadmin, manager); always 200, `ok:false` on failure |
| GET | `/api/topology` | auto-detected network topology graph (`nodes`, `edges`, `stats`, `scan_status`, `layout_updated_at`) with live metrics overlay (superadmin, manager) |
| POST | `/api/topology/scan` | trigger background SNMP neighbor scan; empty body or `{}` scans all enabled SNMP targets, `{"target_id":"<uuid>"}` scans one (202 started / 200 already running; superadmin, manager) |
| GET | `/api/topology/scan/status` | current topology scan progress and per-target errors (superadmin, manager) |
| GET | `/api/topology/targets/{id}/neighbors` | fingerprint, interface inventory, and raw neighbor observations for one target (superadmin, manager) |
| PUT | `/api/topology/layout` | save operator-pinned node positions `{"positions":{"<nodeId>":{"x":0,"y":0}}}` (superadmin, manager) |
| DELETE | `/api/topology/layout` | reset saved topology node positions (204; superadmin, manager) |
| GET/POST/DELETE | `/api/users` | user management (superadmin only) |
| GET/POST/PUT/DELETE | `/api/corporates` | corporate management (list: manager; writes: superadmin) |

Source of truth: `backend/controllers/router.go` (`NewRouter`).

## SLA (`/api/sla`)

Per-device SLA verdicts derived from the same downtime segments and SoF policy as
`/api/metrics/availability` — the two pages can never disagree. Response:

- `target_pct`, `min_coverage_pct`, `sla_policy`: effective global target, the
  coverage threshold under which a device is `nodata`, and the active SoF policy.
- `devices[]`: `target_pct` (global or `targets.sla_target_pct` override),
  `target_override`, `status` (`ok` / `breach` / `nodata`), `uptime_pct` (policy
  adjusted), `down_seconds` (counted), `excluded_down_seconds` (non-SLA SoF),
  `observed_seconds`, `coverage_pct`, `incident_count`, `sof_breakdown`
  (`kita` / `vendor` / `pelanggan` / `uncategorized` seconds), `days[]`
  (availability day cells).
- `total`: fleet sums plus `devices_ok` / `devices_breach` / `devices_nodata` and
  the fleet `status`.

Rules: `status = nodata` when `coverage_pct < min_coverage_pct` or nothing was
observed; otherwise `breach` when `uptime_pct < target_pct`. Unclassified
downtime counts toward SLA while the “Tanpa kategori” policy toggle is on.
Settings live in `/api/settings/sla` (`target_pct`, `min_coverage_pct` plus the
four SoF toggles); per-device target override is `targets.sla_target_pct`
(update: `null`/absent = unchanged, `0` = clear).

## Target cadence and timeout

`interval_seconds` is fixed at `300` for every kind (`models.PollIntervalSeconds`);
a value sent in a create/update body is overwritten, not validated. Script targets
are clamped the same way.

`timeout_seconds` is the per-poll SNMP/ICMP deadline. Sending 0 or omitting it
yields the default **20 s** (`models.PollTimeoutSeconds`, migration 00027). 20 s
leaves room inside the 300 s slot for the three in-interval retries (1 minute
apart, `retryMargin` 5 s before the next regular tick). Raise it per target (e.g.
`300` for OLT script scrapes) when a device's walk is genuinely slow; keep it well
below 300 for icmp/snmp, otherwise a retry cannot be scheduled.

## Metric labels

Every point returned by `/api/metrics` and `/api/metrics/latest` carries
`{metric, value, labels, ts}`. Interface metrics (`ifInOctets`, `ifOutOctets`,
`ifInErrors`, `ifOutErrors`, `ifOperStatus`, `ifSpeed`, `ifHighSpeed`, optical
power) always carry `ifIndex`:

```json
{"metric":"ifInOctets","value":2310000000,"labels":{"ifIndex":"3","name":"sfp-sfpplus2 | JKT-IX"},"ts":"2026-12-12T04:07:38Z"}
```

`name` is display-ready and built by the poller as `ifDescr` plus the operator's
`ifAlias` when that column is filled in (`" | "` separator); devices that leave
`ifAlias` empty report the bare `ifDescr`. Clients should treat `ifIndex` as the
series identity — `name` changes when somebody edits the port description on the
router, and rows written before a rename keep the older name.

OLT metrics carry `pon_id`/`onu_id` (`onu_name` where known) instead.

## Metric stats (`/api/metrics` → `stats`)

`stats` carries one row per series: `{metric, series_id, min, max, avg, count}`.
`min`/`max` are the exact extremes of the raw samples in the window and `count`
is the raw sample count. `avg` is a **time-weighted mean** of the returned chart
points: each point is weighted by `ts_i − ts_{i−1}` seconds (the interval the
stored sample covers — a rate sample is the counter delta over that interval,
and a chart point is the last sample of its bucket). `avg` therefore equals
volume ÷ observed duration and does not depend on poll cadence or gaps; a
per-sample mean counted a four-hour gap as one vote and let a 60 s-cadence epoch
outvote a 300 s one 5:1 (UPSTREAM `if12`, 30 days: 972 vs 1011 Mbps). The first
point's lead is clipped to `from` and capped at the next interval, so a series
that starts mid-window is not diluted. A series with no points (or no usable
duration) keeps the SQL per-sample mean as fallback.

## Examples

Create an ICMP target.

```bash
curl -H "Authorization: Bearer $TOKEN" -X POST localhost:8080/api/targets \
  -H 'Content-Type: application/json' -d '{
  "name":"loopback","kind":"icmp","config":{"host":"127.0.0.1","count":4},
  "interval_seconds":300,"timeout_seconds":20
}'
```

Script target (uses `scripts/example_metric.py`):

```json
{"name":"example","kind":"script","config":{"path":"scripts/example_metric.py"},"interval_seconds":300,"timeout_seconds":20}
```

SNMP target (v2c, generic OIDs):

```json
{"name":"lab","kind":"snmp","config":{
  "host":"10.0.0.1","port":161,"version":"2c","community":"public",
  "oids":[{"name":"sysUpTime","oid":"1.3.6.1.2.1.1.3.0"}]
}}
```

SNMP target using a vendor profile and a group/interface selection:

```json
{"name":"router","kind":"snmp","config":{
  "host":"10.0.0.2","version":"2c","community":"public","profile":"mikrotik",
  "groups":["system","health"],"interfaces":["1","2"],
  "interface_labels":{"1":"uplink","2":"lan"}
}}
```

Create an OLT credential, then a script target that uses it:

```bash
curl -H "Authorization: Bearer $TOKEN" -X POST localhost:8080/api/olt-credentials \
  -H 'Content-Type: application/json' \
  -d '{"name":"olt-1","kind":"cdata","host":"160.25.54.xx","port":10xx,"username":"xxxxxxs","password":"xxxxx"}'

curl -H "Authorization: Bearer $TOKEN" -X POST localhost:8080/api/targets \
  -H 'Content-Type: application/json' -d '{
  "name":"OLT-CDATA","kind":"script",
  "config":{"path":"/scripts/olt_cdata/cdata.py","credential_id":"<uuid>"},
  "interval_seconds":300,"timeout_seconds":300
}'
```
