# Plan: Grouped Devices Metrics (backend + frontend)

Spec: `notes/backend/grouped-devices-metrics.md`.

## Keputusan desain

1. **Grouping read-time, bukan stored.** Mapping metric→group dibangun dari profile SNMP (`snmpoid`, embedded JSON) + aturan host-resources. Tidak ada migration, tidak ada perubahan skema/labels (labels ikut identity dedup — jangan tambah field di sana).
2. **Endpoint availability baru**: `GET /api/metrics/available?target_id=<id>` → daftar group berisi metric yang benar-benar tersimpan untuk target (derive dari `LatestMetrics`). Group kosong dihilangkan. Urutan tetap: `system, cpu, memory, interfaces, health, other`.
3. **History multi-metric**: perluas `GET /api/metrics` dengan `metric` comma-separated (`metric=a,b,c`). Satu metric tetap valid (kompat). Tidak ada endpoint grouped-history baru (YAGNI).
4. **Limit jadi per-metric** (window function `ROW_NUMBER() OVER (PARTITION BY metric ORDER BY ts DESC)`), default 1000, max 5000 per metric. Untuk satu metric hasil identik dengan sekarang; untuk banyak metric, metric低频 tidak kelaparan. Ini perubahan semantik yang disengaja.
5. **Fallback**: metric tidak dikenal → group `other`. `icmp.*` → group `system` (reachability satu keluarga dengan uptime; bukan SNMP, di-handle di layer services).
6. **Limitasi diterima**: metric dinamis dari gauge-table (nama dari kolom name, mis. mtxrGaugeTable) tidak bisa dipetakan statis by-name → masuk `other`. Sesuai catatan spec (fallback stabil). Jangan tambah label group di poller.
7. Frontend: grouping & label dari backend; hapus duplikasi `familyName()`. Identitas series tetap `(metric, labels.ifIndex)`; fix collision data-row saat dua ifIndex punya `labels.name` sama.

## Bentuk response `/api/metrics/available`

```json
[
  { "group": "interfaces", "label": "Interfaces",
    "metrics": [ { "name": "ifInOctets", "display": "RX Bytes" } ] }
]
```

`label` group: System / CPU / Memory / Interfaces / Health / Other.

## Task backend (workdir `backend/`)

### B1. `snmpoid/profile.go` — sumber mapping tunggal
- Tambah `HostResGroup(name string) string` (pindahkan logika `hostResGroup` dari `poller/snmp.go:69`: `hrProcessorLoad`→cpu; prefix `hrMemory|hrDisk|hrStorage`→memory; else "").
- Tambah `GroupFor(name string) string`: cek map name→group yang di-build saat `init()` dari semua `profiles` (Metrics[].Group; kosong = tetap ""), lalu fallback `HostResGroup`. Unknown → "".
- `poller/snmp.go`: `hostResGroup` jadi wrapper satu baris ke `snmpoid.HostResGroup` (test `TestHostResGroup` tetap lulus).

### B2. `services/metric_groups.go` (baru)
- `GroupFor(name)`: `snmpoid.GroupFor`; jika "" dan prefix `icmp.` → `system`; jika "" → `other`.
- `type MetricGroup struct { Group string; Label string; Metrics []MetricInfo }`, `MetricInfo { Name, Display string }` (json tag sesuai contoh di atas).
- Fungsi murni `groupMetrics(list []models.Metric) []MetricGroup`: dedup by metric name, `Display = DisplayName(name)`, urutan group tetap, group kosong omit, metric dalam group urut nama. Fungsi murni → test tanpa DB.
- `MetricService.Available(ctx, targetID)`: `db.LatestMetrics` → `groupMetrics`.

### B3. `models/metrics.go` — multi-metric query
- `MetricFilter.Metric` tetap string (comma-separated). SQL:
  ```sql
  SELECT target_id, metric, value, labels, ts FROM (
    SELECT target_id, metric, value, labels, ts,
           ROW_NUMBER() OVER (PARTITION BY metric ORDER BY ts DESC) AS rn
    FROM metrics
    WHERE ($1 = '' OR target_id::text = $1)
      AND ($2 = '' OR metric = ANY(string_to_array($2, ',')))
      AND ($3::timestamptz IS NULL OR ts >= $3)
      AND ($4::timestamptz IS NULL OR ts <= $4)
  ) t WHERE rn <= $5 ORDER BY ts DESC
  ```
- Clamp limit sama seperti sekarang (≤0 atau >5000 → 1000). Index `metrics_target_metric_ts_idx` sudah mendukung.
- `services.MetricService.Query`: trim spasi tiap elemen comma list sebelum kirim ke model (controller atau service, satu tempat).

### B4. Handler + route
- `controllers/metrics.go`: `availableMetrics` — wajibkan `target_id` (400 via `writeError` bila kosong), panggil `s.Metrics.Available`, `writeJSON`.
- `controllers/router.go`: `r.Get("/available", s.availableMetrics)` di blok `/metrics`.
- Endpoint flat `/api/metrics` & `/api/metrics/latest` tidak berubah bentuk response.

### B5. Test backend (stdlib, colocated, gaya `t.Fatalf` yang ada)
- `services/metric_groups_test.go`: metric dikenal per group (sysUpTime→system, hrProcessorLoad→cpu, hrMemoryUsedPct→memory, ifInOctets→interfaces, mtxrHlProcessorTemperature→health), unknown→other, `icmp.up`→system, dedup nama, group kosong omit, urutan group.
- `snmpoid/profile_test.go`: tambah kasus `GroupFor`/`HostResGroup`.
- Jalankan: `go build ./... && go test ./...`.

## Task frontend (workdir `frontend/`)

Catatan: Next.js 16.4.6 — baca guide relevan di `node_modules/next/dist/docs/` sebelum edit (per `frontend/AGENTS.md`). Perubahan hanya client component + lib, tidak menyentuh routing/server API.

### F1. `lib/api.ts`
- Type `MetricGroup = { group: string; label: string; metrics: { name: string; display: string }[] }`.
- `fetchAvailableMetrics(targetId): Promise<MetricGroup[]>` → `GET /api/metrics/available` (validasi array seperti fetcher lain).
- `fetchMetrics`: `metric: string | string[]` → join `,` (encodeURIComponent via URLSearchParams tetap).

### F2. `components/graph/graph.tsx`
- Load flow: `fetchDevices` (sekali) → `fetchAvailableMetrics(selected)` → satu `fetchMetrics({ metric: semua name dari availability, from, to, limit: 5000 })`. Hapus loop N request.
- Ganti `familyName()` dengan lookup `metricName → { group, label }` dari availability (Map via useMemo). Pills checkbox = group label; state `selectedGroups` pakai key `group`.
- Bucket points per group via lookup; unknown metric (tidak ada di availability, race data baru) → `other`.
- Fix collision `makeChart`: key data-row pakai identity key (`metric|ifIndex` / `metric|labelsJSON`), bukan display name. Series jadi `{ key, label }`; `<Line dataKey={key} name={label}>` agar Legend/Tooltip tetap menampilkan `labels.name`. Dua ifIndex dengan nama sama tidak lagi saling menimpa nilai.
- Pertahankan: range picker, requestId guard, stale banner, layout card per group.

### F3. Validasi frontend
- `npm run typecheck && npm run lint && npm run build`.
- Manual: pilih device SNMP → pills group muncul dari backend; Network tab = 1 request history (bukan N); dua interface bernama sama tampil sebagai dua series terpisah.

## Urutan eksekusi

B1 → B2 → B3 → B4 → B5 (backend selesai, `go test` hijau) → F1 → F2 → F3.

## Risiko / catatan

- Semantik limit berubah jadi per-metric (disengaja, single-metric identik).
- Metric gauge-table dinamis masuk `other` sampai ada metadata nama di profile — jangan akali dengan label baru di row.
- Response history multi-metric bisa besar (≤5000 × jumlah metric); sama dengan total yang sudah di-fetch frontend sekarang, tapi satu koneksi.
- Tidak ada migration DB. Jangan buat migration manual.

## Validasi akhir (manual, backend jalan + DB terisi)

```
curl "http://localhost:8080/api/metrics/available?target_id=<id>"
curl "http://localhost:8080/api/metrics?target_id=<id>&metric=ifInOctets,ifOutOctets&limit=10"
curl "http://localhost:8080/api/metrics?target_id=<id>&metric=ifInOctets&limit=10"   # kompat lama
```
Cek: group kosong tidak muncul; unknown metric → other; single-metric hasil sama seperti sebelum perubahan.