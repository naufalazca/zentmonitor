# ZentMonitor — Scaffold + Backend Poller Awal

## Goal
Inisiasi project Go `zentmonitor`: sistem poller data monitoring (SNMP, ICMP, script Python) + backend API untuk dashboard (SPA menyusul). Fase ini: kerangka folder + backend poller/API minimal yang jalan end-to-end. Frontend & auth ditunda.

## Scope
- IN: folder skeleton, modul Go, koneksi Postgres/TimescaleDB, migrasi skema, engine poller (worker pool), poller ICMP/SNMP/Python, REST API baca/tulis target + baca metrik.
- OUT (nanti): SPA frontend, auth JWT + RBAC, alerting, retensi/retention policy, HA.

## Stack (diputuskan)
- Go 1.23+, module `zentmonitor`.
- Router: `chi` (`github.com/go-chi/chi/v5`).
- DB driver: `pgx` pool (`github.com/jackc/pgx/v5/pgxpool`).
- SNMP: `github.com/gosnmp/gosnmp`.
- ICMP: `github.com/prometheus-community/pro-bing` (butuh privilege/raw socket; jalankan dengan cap atau fallback unprivileged).
- Migrasi: `github.com/pressly/goose/v3` (embedded). **Nama file migrasi dihasilkan `goose create <name> sql` — jangan tulis timestamp manual.**
- Satu binary: `cmd/zentmonitor` menjalankan API + poller (in-process).

## Folder Skeleton
```
zentmonitor/
  cmd/zentmonitor/main.go        # entrypoint: config → db → migrate → poller goroutine → api
  internal/
    config/config.go             # Load dari env
    model/model.go               # Target, Metric, enum Kind
    store/
      postgres.go                # pgxpool init
      migrate.go                 # goose embedded runner
      targets.go                 # CRUD target
      metrics.go                 # insert batch + query
    poller/
      poller.go                  # scheduler + worker pool
      collector.go               # interface Collector: Collect(ctx, Target) ([]Metric, error)
      icmp.go
      snmp.go
      script.go
    api/
      router.go                  # chi routes
      targets.go                 # handlers CRUD target
      metrics.go                 # handler query metrik
      middleware.go              # request id/log, (auth nanti)
  migrations/                    # goose SQL, nama auto
  scripts/example_metric.py      # contoh script Python (kontrak output)
  web/.gitkeep                   # placeholder SPA nanti
  deployments/docker-compose.yml # postgres+timescale, server
  deployments/Dockerfile
  .env.example
  .gitignore
  go.mod
  README.md
```

## Data Model (TimescaleDB)
```sql
-- targets
id uuid pk default gen_random_uuid(),
name text not null,
kind text not null check (kind in ('icmp','snmp','script')),
config jsonb not null default '{}',
interval_seconds int not null default 60,
timeout_seconds int not null default 10,
enabled boolean not null default true,
created_at timestamptz not null default now()

-- metrics (hypertable)
id bigint generated always as identity,
target_id uuid not null references targets(id) on delete cascade,
metric text not null,
value double precision not null,
labels jsonb not null default '{}',
ts timestamptz not null default now()
-- SELECT create_hypertable('metrics','ts');
-- index: (target_id, metric, ts desc)
```
Skema generik: semua sumber → baris metrik. Tidak ada tabel `users` dulu (auth nanti).

## Kontrak per Collector
`Collector` interface: `Collect(ctx, Target) ([]Metric, error)`. Poller insert batch, ignore error target-lemah (log, lanjut).

- ICMP → `icmp.rtt_ms`, `icmp.loss_pct`. config `{host, count}`.
- SNMP → satu metrik per OID (`metric` = nama OID/label). config `{host, port, version, community|v3, oids:[{name,oid}]}`.
- Script → `exec python <path> [args]`, stdout JSON:
  ```json
  {"metrics":[{"metric":"x","value":1.2,"labels":{"k":"v"}}]}
  ```
  config `{path, args:[], env:{}}`. Non-zero exit / JSON invalid = error target.

## Engine Poller
- Startup: muat semua target `enabled`, isi `map[uuid]nextRun` in-memory (now).
- Ticker 1s: cek target due (`nextRun <= now`), set `nextRun = now + interval`, kirim job ke channel.
- Worker pool N (env `POLLER_WORKERS`, default 8) konsumsi job.
- Tiap job: `context.WithTimeout(timeout_seconds)` → pilih collector by kind → Collect → batch insert metrics.
- Reload target saat ada perubahan via API (signal channel / reload func). Simpel: handler CRUD memanggil `poller.Reload()`.

## REST API (tanpa auth dulu, API key middleware nanti)
- `GET /healthz`
- `GET /api/targets`, `POST /api/targets`, `GET /api/targets/{id}`, `PUT /api/targets/{id}`, `DELETE /api/targets/{id}`
- `GET /api/metrics?target_id=&metric=&from=&to=&limit=` → time-series list
- `GET /api/metrics/latest?target_id=` → nilai terakhir per metrik

## Config (env, .env.example)
`DATABASE_URL`, `HTTP_ADDR=:8080`, `POLLER_WORKERS=8`, `MIGRATE_ON_START=true`.

## Ordered Tasks
1. `go mod init zentmonitor`; tambah dependency stack di atas.
2. Buat folder skeleton + `internal/model` (Target, Kind, Metric).
3. `internal/config` (env loader + validasi).
4. `internal/store`: pgxpool init, goose embedded runner, targets CRUD, metrics insert-batch & query.
5. Migrasi awal via `goose create init sql` → isi tabel `targets` + `metrics` + `create_hypertable`.
6. `internal/poller`: engine (scheduler ticker + worker pool + reload), `Collector` interface.
7. Implement `icmp.go`, `snmp.go`, `script.go` sesuai kontrak.
8. `internal/api`: chi router + handler targets & metrics; wire ke poller.Reload.
9. `cmd/zentmonitor/main.go`: rakit semua, graceful shutdown.
10. `scripts/example_metric.py` + `deployments/docker-compose.yml` (image `timescale/timescaledb:latest-pg16`) + Dockerfile + README.
11. Smoke test end-to-end.

## Validation
- `go build ./...` & `go vet ./...` bersih.
- `docker compose up -d`; server start → goose migrasi sukses; `/healthz` 200.
- `POST /api/targets` target ICMP `127.0.0.1` interval 5s → tunggu → `GET /api/metrics?target_id=...` ada `icmp.rtt_ms`.
- Target script pakai `scripts/example_metric.py` → metrik masuk.
- SNMP diuji bila ada device lab; kalau tidak, cukup unit-test parser/collector dengan mock.

## Risks / Notes
- ICMP raw socket butuh privilege; sediakan catatan `cap_net_raw` atau jalankan `pro-bing` mode unprivileged (UDP).
- SNMP v3 config lebih rumit — mulai v2c default, v3 opsional.
- Retensi Timescale (compress/retention policy) ditunda; catat TODO migrasi lanjutan.
- Auth JWT+RBAC ditunda sesuai keputusan user.

## Open Questions
- Nama/identitas device untuk SNMP OID default (vendor-specific?) — bisa mulai generic `sysUpTime`, `ifInOctets`.
- Retensi data mentah (berapa lama) — default biarkan, atur nanti.
