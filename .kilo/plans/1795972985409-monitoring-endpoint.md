# Monitoring Endpoint + Frontend — Implementation Plan

## Goal

- Backend: `GET /api/monitoring` (protected, selalu HTTP 200) berisi beban server HTTP/runtime, laju request/s + error rate, kesehatan TimescaleDB, kesehatan worker poller.
- Frontend: halaman `/monitoring` (4 kartu ringkas + Refresh + auto-refresh 10s), sidebar item "Performance" diganti link aktif "Monitoring".
- `/healthz` tetap liveness public tanpa perubahan.

## Decisions (confirmed)

- Scope metrik: **HTTP + Go runtime**, bukan CPU/RAM OS, bukan `pg_stat_activity`.
- Endpoint: `/api/monitoring`, di dalam `r.Group` basicAuth yang sudah ada (`backend/controllers/router.go:37-79`).
- Status code: selalu `200` dengan `status: "ok" | "degraded"`. Tidak ada 503.
- Poller sehat = `Run()` masih aktif **dan** ada poll selesai dalam `max(2 × interval target tercepat, 2m)`. Default interval 60s → threshold 2m.
- Sidebar: ganti item "Performance" (slug "Soon") di section Monitoring (`frontend/components/base/sidebar.tsx:130-140`) jadi `Link href="/monitoring"` aktif; Alerts & Integrations tetap "Soon".
- UI: 4 kartu (server, requests, database, poller) + `updated_at` + tombol Refresh + polling 10s. Tanpa chart/history/tabel detail. Responsive grid seperti `components/base/layout.tsx:122`.
- Frontend fetch: tambah `fetchMonitoring()` di `frontend/lib/api.ts` memakai helper `get` existing (bukan `fetch` langsung) agar 401 handling konsisten.
- Tanpa dependency baru (backend maupun frontend; `lucide-react` sudah ada). Tanpa migration baru. Tanpa perubahan `go.mod`/`package.json`.
- State backend in-memory; reset saat restart. Frontend menampilkan `degraded` sebagai badge merah/kuning, bukan error crash.

## Backend design

### 1. HTTP metrics collector — baru `backend/controllers/metrics_middleware.go`

- `type httpMetrics struct` konkret (tanpa interface/generic), dibuat via `NewHTTPMetrics()`.
- Fields: `totalRequests`, `totalErrors` (status >= 500), `inFlight`, `startedUnix` (`atomic.Int64`); 60 bucket `atomic.Int64` untuk request & error; `bucketSecond atomic.Int64` untuk lazy-reset bucket saat detik berganti.
- `Snapshot() httpSnapshot` returns:
  - `requests_per_second` = jumlah bucket 60 detik terakhir / 60 (float)
  - `error_rate` = errors / requests (0 bila 0 request)
  - `in_flight`, `total_requests`, `uptime_seconds`
  - `goroutines` (`runtime.NumGoroutine()`), `heap_alloc_mb` (`runtime.ReadMemStats`)
- Middleware: `inFlight.Add(1)`, wrap `ResponseWriter` (`WriteHeader` + `Write` + `Unwrap()` agar chi `middleware.Logger`/`Recoverer` tetap bekerja), catat status >= 500 sebagai error, `defer inFlight.Add(-1)`.
- Pasang di `NewRouter` pada group yang sama dengan `/api` (setelah `corsDev`), sebelum route. Jangan pakai `prometheus/client_golang`.

### 2. DB + Timescale health — baru `backend/models/health.go`

```go
type DBHealth struct {
    Reachable  bool   `json:"reachable"`
    TimescaleDB bool  `json:"timescaledb"`
    Hypertable bool   `json:"metrics_hypertable"`
    LatencyMS  int64  `json:"latency_ms"`
    Error      string `json:"error,omitempty"`
}
func (s *DB) Health(ctx context.Context) DBHealth
```

- `pool.Ping(ctx)` dengan `context.WithTimeout(ctx, 2*time.Second)` → `reachable` + latency.
- Cek extension dulu: `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname='timescaledb')`.
- Hanya bila extension ada, query `timescaledb_information.hypertables` untuk `hypertable_name='metrics'`. Hindari reference view itu di stock Postgres.
- `degraded` bila `!reachable` ATAU extension aktif tapi bukan hypertable. Plain Postgres (extension tidak ada) = **ok**, sesuai fallback `backend/models/migrate.go:31-81`.
- Jika query gagal walau ping sukses, isi `Error`, `reachable=true`, `timescaledb=false`; handler tetap 200 + degraded bila Error != "".

### 3. Poller health — ubah `backend/poller/poller.go`

```go
type PollerHealth struct {
    Running         bool      `json:"running"`
    Workers         int       `json:"workers"`
    LastPollAt      time.Time `json:"last_poll_at"`
    IntervalSeconds int       `json:"interval_seconds"`
    Healthy         bool      `json:"healthy"`
}
func (p *Poller) Health(now time.Time) PollerHealth
```

- `running`: `atomic.Bool`, set true di awal `Run`, false via `defer`.
- `lastPollAt`: `atomic.Int64` unix nano, update di `pollOne` setelah `InsertMetrics` selesai (termasuk `len(rates)==0`, tetap siklus selesai).
- `interval_seconds`: minimum `t.IntervalSeconds` dari `normalize(t)` di `Run`/`reload`; `atomic.Int64`, default 60 bila tidak ada target aktif.
- `Healthy` = `running && !lastPollAt.IsZero() && now.Sub(lastPollAt) <= max(2*interval, 2m)`.
- Edge case: startup sebelum poll pertama → degraded (jujur). Semua target di-disable → stale → degraded (disengaja; "idle = ok" ditolak karena menyembunyikan poller mati).

### 4. Wire + handler

- `Server` (`router.go:16-23`) tambah fields: `DBHealth func(context.Context) models.DBHealth`, `PollerHealth func(time.Time) poller.PollerHealth`, `HTTP *httpMetrics`.
- Catatan layering: controller akan import `poller` untuk tipe function. Ini acceptable (satu arah, tidak ada cycle); alternatif `services.MonitorService` DITOLAK karena hanya menambah file tanpa logic.
- `NewRouter(s, webDir, hm *httpMetrics)`. Satu-satunya caller `backend/main.go:62`; update test yang panggil `NewRouter` (`controllers/router_static_test.go`, cek juga file test lain).
- `main.go`: `hm := controllers.NewHTTPMetrics()`, isi tiga field di atas (`DBHealth: st.Health`, `PollerHealth: p.Health`, `HTTP: hm`).
- Route: `r.Get("/monitoring", s.monitoring)` di dalam `r.Route("/api", ...)`.
- Handler `backend/controllers/monitoring.go`:
  - `ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)`
  - `dbH := s.DBHealth(ctx)`, `pH := s.PollerHealth(time.Now())`, `httpH := s.HTTP.Snapshot()`
  - `status = "ok"`; degraded bila `!dbH.Reachable || dbH.Error != "" || (dbH.TimescaleDB && !dbH.Hypertable) || !pH.Healthy`
  - selalu `writeJSON(w, http.StatusOK, payload)`

Response shape (kontrak frontend):
```json
{
  "status": "degraded",
  "timestamp": "2026-11-29T17:23:05Z",
  "server": {
    "goroutines": 42, "heap_alloc_mb": 12.4,
    "in_flight": 1, "total_requests": 8123,
    "uptime_seconds": 3600
  },
  "requests": { "per_second": 3.4, "error_rate": 0.002 },
  "database": {
    "reachable": true, "latency_ms": 1,
    "timescaledb": true, "metrics_hypertable": true,
    "error": ""
  },
  "poller": {
    "running": true, "workers": 8,
    "last_poll_at": "2026-11-29T17:22:58Z",
    "interval_seconds": 60, "healthy": true
  }
}
```

## Frontend design

### 5. API helper — ubah `frontend/lib/api.ts`

Tambah types + function:

```ts
export type MonitoringResponse = {
  status: "ok" | "degraded"
  timestamp: string
  server: {
    goroutines: number; heap_alloc_mb: number; in_flight: number
    total_requests: number; uptime_seconds: number
  }
  requests: { per_second: number; error_rate: number }
  database: {
    reachable: boolean; latency_ms: number; timescaledb: boolean
    metrics_hypertable: boolean; error?: string
  }
  poller: {
    running: boolean; workers: number; last_poll_at: string | null
    interval_seconds: number; healthy: boolean
  }
}
export async function fetchMonitoring(): Promise<MonitoringResponse> {
  return get<MonitoringResponse>("/api/monitoring")
}
```

`get` sudah private di file yang sama; `fetchMonitoring` dipanggil dari client component.

### 6. Halaman + komponen

- Baru `frontend/app/monitoring/page.tsx`: Server Component dengan `AuthGuard`, `Header`, `Sidebar`, `main`, `metadata: { title: "Monitoring | Zentmonitor" }`, merender `<Monitoring />` — ikut pola `frontend/app/graph/page.tsx`.
- Baru `frontend/components/monitoring/monitoring.tsx`: `"use client"`.
  - State: `data: MonitoringResponse | null`, `error: string | null`, `loading: boolean`, `updatedAt: number | null`.
  - `load()` via `fetchMonitoring()`; guard `fetchingRef` seperti `components/base/layout.tsx:53-54` agar tidak parallel request.
  - `useEffect`: setTimeout 0 + `setInterval(..., 10000)`; cleanup keduanya.
  - Header kanan: tombol Refresh (`RefreshCw` dari lucide, `disabled={loading}`, spinning saat loading) — samakan dengan `components/base/layout.tsx:102-113`.
  - Error banner bila `error !== null`; bila `data` lama masih ada, tampilkan "— showing stale data" (pola layout.tsx:115-120).
  - 4 kartu responsive `grid gap-3 sm:grid-cols-2 lg:grid-cols-4` (pola layout.tsx:122):
    1. **Server load**: goroutines, in-flight, heap MB, uptime (format `Xh Ym`).
    2. **Requests**: `per_second.toFixed(1)` `/s`, error rate `%`, total requests.
    3. **TimescaleDB**: badge `ok/degraded` dari `reachable && error==="" && (!timescaledb || metrics_hypertable)`; baris versi status: Timescale on/off, hypertable yes/no, latency ms.
    4. **Worker poller**: badge `healthy` (hijau) / `degraded` (merah); running, workers, interval, last poll (`relativeTime` helper lokal seperti layout.tsx:23-33).
  - Badge status global di header: `status === "ok"` hijau, `degraded` kuning/merah, plus `updatedAt` lokal (bukan `timestamp` server, agar jelas kapan UI fetch terakhir).
  - Semua angka dijaga terhadap `null`/`undefined` — gunakan `data ?? fallback` dan `toFixed` hanya setelah cek `typeof === "number"`.
- Ubah `frontend/components/base/sidebar.tsx:134-140`: ganti `<span>` "Performance" dengan `<Link href="/monitoring">` memakai pola `aria-current` + `cn(...)` yang sama dengan link Dashboard/Credentials, icon `Gauge` tetap dipakai (atau `Activity` jika konflik — pilih yang sudah di-import).
- Tidak ada perubahan `Header` — title otomatis "Monitoring" dari pathname (`components/base/header.tsx:16-17`).

### 7. Dokumentasi

- `README.md` tabel API: tambah `GET /api/monitoring`.
- `README.md` Notes: sebut metrik in-memory (reset saat restart), arti `degraded`, halaman UI `/monitoring`.
- Tidak ada perubahan migrations/compose/env.

## Files

| File | Aksi |
|---|---|
| `backend/controllers/monitoring.go` | baru — handler + payload structs |
| `backend/controllers/metrics_middleware.go` | baru — `httpMetrics`, `NewHTTPMetrics`, `Snapshot`, middleware |
| `backend/models/health.go` | baru — `DBHealth`, `(*DB).Health` |
| `backend/poller/poller.go` | ubah — health state + `Health()` |
| `backend/controllers/router.go` | ubah — param `hm`, middleware, route `/api/monitoring`, field `Server` |
| `backend/main.go` | ubah — bikin `hm`, wiring `Server` |
| `backend/controllers/router_static_test.go` (dan caller `NewRouter` lain) | ubah — signature test |
| `backend/poller/poller_test.go` | tambah — test freshness `Health()` |
| `backend/models/health_test.go` | baru — test; pakai fake pool/SQL mock bila praktis, kalau tidak tulis test ping-failure dengan `context` cancel; jangan paksa DB nyata |
| `frontend/app/monitoring/page.tsx` | baru — route page |
| `frontend/components/monitoring/monitoring.tsx` | baru — cards + auto-refresh |
| `frontend/lib/api.ts` | ubah — `MonitoringResponse`, `fetchMonitoring()` |
| `frontend/components/base/sidebar.tsx` | ubah — Performance → link `/monitoring` |
| `README.md` | ubah — API table + catatan |

## Validation

1. `cd backend && go build ./...`
2. `cd backend && go test ./...` — minimal: poller health freshness + handler monitoring pakai stub health func; auth tetap 401 tanpa kredensial.
3. `cd frontend && npm run lint && npm run build` ( Pastikan tidak ada unused import / type error ).
4. Manual API (DB dev `127.0.0.1:5433`):
   ```bash
   cd backend && go run .
   curl -u admin:change-me localhost:8080/api/monitoring
   ```
   Verifikasi: `status=ok` saat normal; `requests.per_second > 0` setelah request; `database.timescaledb=true` & `metrics_hypertable=true`; `poller.healthy=true` setelah ≥1 poll.
5. Manual UI: buka `/monitoring`, login, verifikasi 4 kartu terisi, Refresh bekerja, angka berubah tiap 10s, sidebar "Monitoring" aktif (`aria-current="page"`), mobile sidebar juga punya link.
6. Negative case: stop DB → endpoint masih 200 + `status=degraded`, UI badge degraded tanpa crash.

## Risks / Notes

- Ring buffer 60 bucket: angka request/s turun sesaat setelah restart/inaktivitas — document as in-memory.
- `runtime.ReadMemStats` STW singkat; hanya saat endpoint dihit.
- `ResponseWriter` wrapper wajib `Unwrap()` agar chi middleware lain tidak putus.
- `lastPollAt` hanya update saat `pollOne` dipanggil; tidak ada target aktif → degraded. Disengaja.
- Jangan tambah migrasi/dependency, jangan simpan state ke DB.
- Plan ini tidak mengubah source; eksekusi butuh implementation-capable agent.
