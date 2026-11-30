# Plan — Dropdown Range + Interval untuk query graph

Tujuan: ganti kontrol range 1h/6h/24h dengan dropdown 7 pilihan, tambah dropdown interval bucket 1m/5m/10m, dan pastikan jumlah point terkendali pada range panjang. Tidak mengubah interval polling device.

## Handoff graphify (selesai)

Graph existing dipakai, tidak rebuild. Expansion dari vocab graph (12 token): `[query, filter, dropdown, interval, chart, time, timescale, database, api, component, frontend, dashboard]`. Traversal BFS menemukan jalur utama: `chart.tsx` → `api.ts` → `router.go` → `controllers/metrics.go` → `services/metrics.go` → `models/metrics.go` → `metrics` hypertable (`notes/backend/timescaledb-not-installed-in-development.md`). Sumber dibuka langsung untuk verifikasi.

## Evidence (source locations)

- `frontend/components/graph/graph.tsx:36-40` — `ranges` hanya 1h/6h/24h. Render button group `379-397`. Fetch `145-153` memakai `rangeRef.current`, `limit` adaptif `names.length * 240`.
- `frontend/components/dashboard/dashboard-graph.tsx:127-135` — hardcoded `60*60*1000`, `limit: 2000`. Config disimpan localStorage per widget (`23-29,43-65,194-203`).
- `frontend/lib/api.ts:245-264` — `fetchMetrics` kirim `target_id,metric,from,to,limit`; belum kirim bucket; tidak baca response header.
- `backend/controllers/metrics.go:11-40` — `queryMetrics` parse `target_id,metric,from,to,limit`; belum parse bucket.
- `backend/models/metrics.go:66-86` — `MetricFilter` belum punya bucket; `maxPointsPerSeries = 240`, `defaultRange = 1h`, `maxRange = 7d`.
- `backend/models/metrics.go:132-135,155-172` — bucket dihitung dari `range/240`; SQL `floor(extract(epoch FROM ts)/GREATEST($n,1))`.
- `backend/services/metrics.go:18-29` — `Query` hanya trim CSV metric; tidak perlu ubah logika.
- `frontend/components/ui/select.tsx:193-204` — Base UI Select primitives tersedia, sudah dipakai di form lain.
- `frontend/components/graph/chart.tsx:169-174` — `formatTime` hanya jam+menit; perlu tanggal untuk range ≥3d.

Audit tambahan: `fetchLatestMetrics` (`api.ts:227-233`) tanpa caller; `fetchDevices` (`api.ts:390-459`) memakai `/api/metrics/latest` untuk status 10s, bukan time-series ber-range. `/api/monitoring` dan `HealthWidget` adalah snapshot, bukan series. Jadi "semua halaman metrik yang ber-range" = `Graph` + `DashboardGraph`. Status/health poll tetap 10s/15s.

## Keputusan

1. Range dropdown: `1h, 6h, 12h, 24h, 3d, 7d, 30d`. Default `1h`.
2. Interval dropdown: `1m, 5m, 10m` (= bucket agregasi SQL, BUKAN polling device). Default mengikuti range: `1h/6h → 1m`; `12h/24h/3d/7d/30d → 5m`.
3. Ganti range selalu reset interval ke default range; user boleh override setelahnya.
4. `maxRange` dinaikkan `7d → 30d`. Tanpa migrasi/schema change.
5. `maxPointsPerSeries` dinaikkan `240 → 2000`. Jika bucket diminta lebih kecil dari `ceil(range/2000)`, bucket dinaikkan otomatis (clamp). UI menampilkan interval efektif, mis. `30d` + `5m` → efektif ±`22m`. Tidak memotong window.
6. Backend mengembalikan interval efektif lewat response header `X-Effective-Bucket-Seconds`. Frontend wajib menampilkan nilai ini saat berbeda dari pilihan.
7. `bucket_seconds` divalidasi di controller: allow `60`, `300`, `600`, atau kosong; selain itu `400`.
8. `limit` global naik mengikuti budget baru; server cap `5000 → 20000`, default `1000 → 5000`. Frontend kirim `min(20000, max(1000, names.length * 2000))`.
9. Satu komponen shared `MetricRangeControls` dipakai `Graph` dan `DashboardGraph`. DashboardGraph menyimpan range+interval di `GraphConfig` localStorage per widget; `Graph` cukup state lokal.
10. Tidak ada migrasi DB, tidak ada perubahan poller/SNMP.

## Tasks terurut

1. **Backend model** — `backend/models/metrics.go`
   - `MetricFilter` tambah `BucketSeconds int`.
   - `maxPointsPerSeries = 2000`, `maxRange = 30 * 24 * time.Hour`.
   - Extract helper `effectiveBucket(from, to time.Time, requested int) int64`:
     - `minBucket = ceil(to.Sub(from) / maxPointsPerSeries)` dalam detik, minimum `1`.
     - `bucket = max(requested, minBucket, 1)`; `requested == 0` diperlakukan `60`.
     - Pakai helper ini di `buildMetricsQuery`, ganti blok `132-135`.
   - Naikkan limit clamp: `>5000 → 1000` menjadi `>20000 → 5000`.

2. **Backend controller** — `backend/controllers/metrics.go`
   - Parse `bucket_seconds` dengan `strconv.Atoi`; izinkan `""`, `60`, `300`, `600`; selain itu `writeError(w, 400, "invalid bucket_seconds")`.
   - Set `f.BucketSeconds`.
   - Hitung bucket efektif untuk header memakai helper yang diekspor dari `models` (atau setter `MetricFilter.EffectiveBucketSeconds()`), lalu `w.Header().Set("X-Effective-Bucket-Seconds", strconv.FormatInt(...))` sebelum `writeJSON`.
   - Pastikan error/early-return tidak menulis header success.

3. **Backend test** — `backend/models/metrics_test.go` (atau file test existing)
   - Table test `effectiveBucket`: `1h/1m→60`, `6h/1m→60`, `12h/5m→300`, `24h/5m→300`, `3d/5m→300`, `7d/1m→360`, `30d/5m→1296`, `30d/600→1296`.
   - Assertion clamp `maxRange` tidak memotong `to`; `from` mundur maksimal 30d.
   - `go test ./...`.

4. **API client** — `frontend/lib/api.ts`
   - `fetchMetrics(params)` tambah `bucketSeconds?: number` ke signature dan query string.
   - Return type berubah dari `Metric[]` ke `{ points: Metric[]; bucketSeconds: number }`.
   - Baca `response.headers.get("X-Effective-Bucket-Seconds")`; fallback ke `params.bucketSeconds ?? 60`. Parsing header harus toleran (invalid/absen → fallback).
   - Simpan type `MetricsResponse` bila perlu; jangan ubah `fetchDevices`, `fetchLatestMetrics`, `fetchMonitoring`.

5. **Shared control** — file baru `frontend/components/graph/metric-range-controls.tsx`
   - Export `RANGE_OPTIONS` (label+ms), `INTERVAL_OPTIONS` (label+detik), `defaultBucketForRange(ms)`.
   - Komponen client: dua `Select` dari `frontend/components/ui/select.tsx`, label "Range" dan "Interval".
   - Props: `rangeMs`, `bucketSeconds`, `effectiveBucketSeconds`, `onRangeChange(ms)`, `onBucketChange(seconds)`, `disabled?`.
   - Saat `effectiveBucketSeconds !== bucketSeconds`, tampilkan teks kecil: `Efektif: {formatInterval(effectiveBucketSeconds)} — disesuaikan agar ±2000 point/series.` `formatInterval` bulatkan ke menit terdekat.
   - Accessibility: `SelectLabel`/`SelectValue`, `aria-label`, focus ring konsisten dengan kontrol existing.

6. **Graph page** — `frontend/components/graph/graph.tsx`
   - Hapus `ranges` lokal (`36-40`) dan button group (`379-397`); pakai `MetricRangeControls` di `controls`.
   - State: `range` (ms), `bucketSeconds`, `effectiveBucketSeconds`; ref untuk keduanya mengikuti pola `rangeRef` existing.
   - Handler range: set `rangeRef`, `bucketRef = defaultBucketForRange(ms)`, state, lalu `load("points")`. Handler bucket: set ref+state, lalu `load("points")`.
   - `fetchMetrics` dipanggil dengan `bucketSeconds: bucketRef.current`; hasil destructured `{ points, bucketSeconds: effective }`; `setPoints(points)`, `setEffectiveBucketSeconds(effective)`.
   - `limit` adaptif pakai `2000` bukan `240`.

7. **DashboardGraph widget** — `frontend/components/dashboard/dashboard-graph.tsx`
   - `GraphConfig` tambah `rangeMs?: number`, `bucketSeconds?: number`.
   - `readConfig` isi default: `rangeMs = 3600000`, `bucketSeconds = 60`; validasi terhadap option list (fallback default bila korup).
   - Render `MetricRangeControls` di header widget; `update()` dipanggil untuk range/bucket agar tersimpan per widget.
   - Effect fetch `118-153`: pakai `config.rangeMs`, `config.bucketSeconds`, `limit: min(20000, max(1000, names.length*2000))`; dependency effect tambah kedua field.
   - Destructuring hasil `fetchMetrics`; simpan `effectiveBucketSeconds` di state lokal.

8. **Axis label** — `frontend/components/graph/chart.tsx`
   - Di `ChartCard`, hitung span dari `chart.data` pertama/terakhir. Jika `>24h`, `tickFormatter` dan `labelFormatter` pakai `Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })`; di bawah 24h tetap `formatTime` saat ini.
   - Tooltip tetap memakai `formatChartValue`; jangan ubah warna/dash.

9. **Dokumentasi perilaku** — `README.md` bagian API/graph bila ada contoh `from/to`; tambah `bucket_seconds` dan header efektif. Jangan buat file docs baru.

## Rollout / kompatibilitas

- Caller lama tanpa `bucket_seconds`: backend memakai default `60` dan clamp 2000 point/series. Response tetap array + header baru; perubahan return type hanya di frontend internal.
- Tidak ada migrasi: `maxRange`/bucket murni query-time. `metrics` hypertable Timescale tetap memakai chunk 1d; range 30d akan menyentuh ±30 chunk, jadi uji latency sebelum merge.
- Jika query 30d lambat, turunkan `maxPointsPerSeries` ke 1200 (cukup untuk trend) — jangan kembalikan ke 240 kecuali user meminta interval benar-benar 1m/5m tanpa clamp.

## Validasi

1. `go test ./...` di root backend; `npm run lint && npm run typecheck && npm run build` di `frontend/` (script disesuaikan dengan `package.json`).
2. Manual API:
   - `GET /api/metrics?...&from=<30d>&to=now&bucket_seconds=300` → header `X-Effective-Bucket-Seconds: 1296`, jumlah point/series ≤2000, window tetap 30d.
   - `bucket_seconds=700` → `400 invalid bucket_seconds`.
   - `from` lebih tua dari 30d → clamping ke 30d, tidak error.
3. UI:
   - Graph: ganti range 1h→30d → interval otomatis 1m→5m, label efektif muncul; override ke 1m → label efektif tetap tampil; refresh menunjukkan 1 request `/api/metrics`.
   - DashboardGraph: konfigurasi widget tersimpan setelah reload; dua widget boleh punya range berbeda.
   - Axis 3d/7d/30d menampilkan tanggal, bukan hanya jam.
4. `EXPLAIN (ANALYZE, BUFFERS)` untuk 30d, 1 target, bucket efektif; catat p95. Bandingkan dengan 7d existing.
5. Setelah implementasi, jalankan `graphify update .` sesuai aturan sesi (hanya setelah source berubah).

## Selesai / out of scope

- Tidak mengubah `/api/metrics/latest`, status poll 10s, `/api/monitoring`, `HealthWidget`, atau interval poller device.
- Tidak menambah dependency, migration, atau timestamp manual.
- Plan mode aktif; tidak ada source file yang diubah di sesi ini. Eksekusi butuh agent implementation-capable.
