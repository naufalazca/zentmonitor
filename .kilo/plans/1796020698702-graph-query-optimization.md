# Plan — Optimasi query tampilan graph

Tujuan: kurangi latency dan beban DB saat membuka `/graph` tanpa mengubah perilaku UI. Fokus: query metrics dan waterfall fetch. Tidak termasuk tuning polling SNMP atau formatting chart.

## Temuan utama (evidence)

Graphify query dijalankan pada graph existing; expansion: `[query, graph, fetch, load, reload, metrics, chart, dashboard, device, indexed]`.

### Backend
- Endpoint graph: `GET /api/metrics` (`backend/controllers/router.go:85-89`, handler `backend/controllers/metrics.go:11-40`, service `backend/services/metrics.go:18-29`).
- SQL utama `backend/models/metrics.go:95-116`:
  - `GROUP BY target_id, metric, labels, floor(extract(epoch FROM ts)/GREATEST($6,1))`
  - `array_agg(value ORDER BY ts DESC)[1]`
  - `ROW_NUMBER() OVER (PARTITION BY target_id, metric, labels ORDER BY max(ts) DESC)`
  - filter `$1::uuid IS NULL OR target_id=$1`, `$2='' OR metric=ANY(string_to_array($2,','))`, `$3/$4` time opsional.
- Frontend mengirim `metric=<csv semua metric>` dan `limit=5000` (`frontend/components/graph/graph.tsx:101-112`).
- Query lain: `GET /api/metrics/latest` → `LatestMetrics` (`backend/models/metrics.go:142-148`) dipanggil tanpa `target_id` (`frontend/lib/api.ts:390-394`), jadi `($1 IS NULL)` → scan semua target dalam window 2 jam.
- Index ada: `metrics_target_metric_ts_idx (target_id, metric, ts DESC)` (`backend/migrations/00001_init.sql:24`). Tidak ada index leading `ts` atau `(target_id, metric, labels, ts DESC)`.
- Timescale chunk 1 hari + compression 7 hari sudah sesuai (`backend/migrations/00005_metrics_storage.sql:32-37`).

### Frontend
- Mount `/graph` memicu double load: `setTargetId` di `load()` (`graph.tsx:98`) sementara `load` bergantung `targetId` (`graph.tsx:134`, effect `136-139`).
- Tiap ganti range memanggil `load()` penuh: `/targets`, `/metrics/latest`, `/metrics/available`, `/metrics` (`graph.tsx:84-134,348`), padahal hanya `/metrics` berubah.
- `fetchDevices()` selalu memanggil `/metrics/latest` global (`api.ts:390-394`).
- Transform berat: `byGroup.set(..., [...lama, point])` (`graph.tsx:286`), `ratePoints` spread+sort (`chart.tsx:111-119`), `makeChart` object spread + `JSON.stringify` (`chart.tsx:137-163`).

## Keputusan desain
- Optimasi dibagi dua jalur: DB/query shape (backend) dan penghapusan request berulang (frontend). Keduanya saling独立; bisa diimplementasikan bertahap.
- Prioritas: query shape + index dulu (dampak terbesar), lalu frontend waterfall, lalu mikro-opt transform.
- Jangan buat manual timestamp migrasi. Gunakan generator migrasi project (`go run ./backend/cmd/migrate ...` atau tool yang dipakai repo) → nama migration otomatis.
- Out of scope: poller/SNMP, interval polling dashboard/devices, ganti library chart.

## Tasks terurut

1. **Tambah index pendukung (migration自动生成, no manual timestamp)**
   - `CREATE INDEX CONCURRENTLY metrics_ts_idx ON metrics (ts DESC);` untuk `LatestMetrics` tanpa target + health count (`backend/models/health.go:106-108`).
   - Opsional setelah benchmark: `CREATE INDEX CONCURRENTLY metrics_target_metric_labels_ts_idx ON metrics (target_id, metric, labels, ts DESC);` untuk `DISTINCT ON`. Catat biaya write/index size sebelum apply.
   - Validasi: `EXPLAIN (ANALYZE, BUFFERS)` sebelum/sesudah.

2. **Perketat query `QueryMetrics` (`backend/models/metrics.go:95-116`)**
   - Bangun varian SQL dinamis: `target_id=$1` hanya jika ada; `metric=ANY(...)` hanya jika list non-empty; `from`/`to` wajib dengan default 1h dan cap maks (mis. 7d). Hilangkan OR-wrapper yang memaksa generic plan.
   - Ganti `array_agg(...)[1] + ROW_NUMBER()` dengan dua pass `DISTINCT ON`:
     - pass 1: `DISTINCT ON (target_id, metric, labels, bucket) ... ORDER BY ..., ts DESC`
     - pass 2: `DISTINCT ON (target_id, metric, labels) ... ORDER BY ..., ts DESC LIMIT $n`
   - Pastikan bucket memakai `GREATEST($6,1)` tetap, dan hasil setara (latest value per bucket per series, max 240 point/series).

3. **Selaraskan `LatestMetrics` (`backend/models/metrics.go:142-148`)**
   - Jika figur `labels` tidak dipakai client, pertimbangkan `DISTINCT ON (target_id, metric)` atau `metric=ANY(...)` saat target diketahui.
   - Pastikan index dari task 1 dipakai untuk query tanpa target.

4. **Hilangkan double initial load (`frontend/components/graph/graph.tsx:78-134,328-331`)**
   - Pakai `targetIdRef` sebagai source-of-truth fetch. `load()` baca ref; hapus `targetId` dari dependency effect. Saat ganti device: set ref + state, lalu panggil `load()` eksplisit.

5. **Pisahkan metadata vs points (`graph.tsx:84-134,348,600`)**
   - `loadMetadata()` → `/targets`, `/metrics/latest`, `/metrics/available`.
   - `loadPoints()` → `/api/metrics` saja.
   - Range change panggil `loadPoints()`; device change/Refresh panggil keduanya sesuai kebutuhan.

6. **Kurangi over-fetch (`graph.tsx:101-112`)**
   - `limit` adaptif: `Math.min(5000, Math.max(1000, names.length * 240))`.
   - Jika `selectedGroups=[]`, defaultkan semua group setelah `available` agar chart tidak kosong; atau filter `names` menurut `selectedGroups` bila perilaku diubah disetujui.

7. **Mikro-opt frontend transform (opsional, setelah DB & request selesai)**
   - `graph.tsx:286`: `push()` ke array existing, bukan spread.
   - `chart.tsx:111-119,137-163`: push + sort sekali, hindari object spread per point.
   - `dashboard-graph.tsx:159-185`: `Map<metric, group>`.

## Risiko
- Perubahan `DISTINCT ON` harus diuji kesetaraan hasil terhadap query lama (nilai, timestamp, jumlah point) pada data nyata.
- Index baru meningkatkan ukuran DB dan biaya insert; gunakan `CONCURRENTLY`, evaluasi dengan benchmark sebelum commit permanent.
- Cap waktu (`from`/`to`) mengubah perilaku API jika caller mengirim rentang > cap; koordinasikan dengan dashboard (`dashboard-graph.tsx:129-135`) agar tidak kena regresi.

## Validasi
1. `EXPLAIN (ANALYZE, BUFFERS)` untuk `/api/metrics` (1 target, 1h/6h/24h) dan `/api/metrics/latest` (tanpa target) sebelum/sesudah.
2. Bandingkan response lama vs baru: jumlah series, nilai terbaru per bucket, urutan `ts` untuk 3 skenario (target saja, target+metric filter, tanpa target).
3. Browser DevTools: hitung request `/graph` mount → target 2 request awal (bukan 8+) dan range change → 1 request `/api/metrics`.
4. `go test ./...` bila tersedia; `npm run lint && npm run build` di `frontend/`.
5. Load test ringan dengan several device + 24h range; catat p95 latency.

## Open questions
- Apakah TimescaleDB dipakai di produksi atau fallback plain Postgres? (Mempengaruhi urgensi `metrics_ts_idx` dan `CONCURRENTLY`.)
- Apakah client lain selain frontend mengandalkan `from`/`to` opsional pada `/api/metrics`? Jika ya, default/cap perlu disepakati.

## Catatan mode
Plan mode aktif. Tidak ada source file yang diubah. Untuk eksekusi, switch ke agent implementation-capable.

## Hasil implementasi (deviasi terukur)

Migrasi: repo tidak punya generator (`goose` embed `*.sql`, `Migrate()` jalan otomatis saat start). File dibuat manual dengan nomor urut → `backend/migrations/00008_metrics_ts_index.sql`. Karena `metrics` bisa berupa hypertable, `CREATE INDEX CONCURRENTLY` ditolak TimescaleDB → index biasa (jalankan di window sepi untuk tabel besar).

Benchmark pada 109.469 baris data nyata (Postgres 18, non-Timescale) mengubah dua keputusan plan:

1. **DISTINCT ON dua pass ditolak.** 24h semua target: 711 ms vs 206 ms untuk `array_agg` + `GROUP BY`. `floor(extract(epoch...))` tidak bisa dipakai sebagai sort key index, jadi DISTINCT ON hanya menambah satu sort penuh. Body query tetap group-by; yang berubah hanya WHERE dinamis.
2. **Index komposit `(target_id, metric, labels, ts DESC)` ditolak.** `LatestMetrics` tanpa target: 70,5 ms vs 70 ms tanpa index, dan ukuran 10 MB (vs 800 KB index `ts` tunggal). Tidak dipakai planner untuk DISTINCT ON.

Yang diterapkan:
- `metrics_ts_idx (ts DESC)`: count 60s DB stats 1,34 ms → 0,06 ms; `LatestMetrics` satu target 14,5 ms → 12,6 ms (generic plan).
- WHERE dinamis tanpa OR-wrapper: graph 1 target 24h, generic plan 106 ms → 36 ms.
- `from`/`to` wajib (default 1h, cap 7d), `metric=` kosong tidak lagi cocok dengan satu series string kosong.
- Frontend: `load(mode)` + ref; mount 4 request (sebelumnya 8 karena double load), range change 1 request, ganti device 2.
- Kesetaraan hasil diverifikasi via `EXCEPT` (0 baris beda) untuk query 1 target 24h.

