# Rencana: Widget Graph Dashboard Stabil & Terisolasi

## Tujuan
Buat widget graph di dashboard benar-benar mandiri: konfigurasi, pilihan metric, range, dan data milik widget masing-masing. Mengubah/menambah/menghapus satu widget graph tidak boleh mengubah widget graph lain. Tetap pakai preset metric group ala LibreNMS/Zabbix (system/CPU/memory/interface/health/OLT/other). Tidak mengubah halaman `/graph`.

## Fakta Kode Saat Ini
- `frontend/app/dashboard/page.tsx`已经是 shell + `<Dashboard />`; tidak perlu diubah kecuali ada wiring baru.
- `frontend/components/dashboard/dashboard.tsx` memakai `WidgetBoard` dengan widget `graph:<id>`; ID baru dari `newGraphId()`, tetapi `normalize()` mengubah legacy `"graph"` menjadi `"graph:default"` untuk semua entri → konflik ID.
- `DashboardGraph` menyimpan config di localStorage `zentmonitor:dashboard-graph:<id>`; state React lokal. Efek fetch bergantung pada `selectedGroups` (array baru dari `config`), jadi perubahan objek config memicu fetch ulang.
- `WidgetBoard` menyimpan layout global per page (array string) ke backend; backend `validatePageWidgets` menolak ID graph duplikat dan tak boleh spasi.
- Builder chart (`components/graph/*`) dipakai bareng halaman `/graph`. Jangan ubah builder sembarangan; bungkus lapisan dashboard-only.

## Keputusan
1. Fokus hanya dashboard. `/graph` tidak tersentuh. Reuse `ChartGrid`, `MetricRangeControls`, dan builder chart yang ada apa adanya.
2. Identitas widget = `graph:<id>` unik. `default` bukan ID sah untuk banyak widget. Legacy `"graph"` dinormalisasi ke ID unik baru (tanpa timestamp manual; cukup `crypto.randomUUID()` atau counter deterministik dari index + suffix acak), bukan `"graph:default"` untuk semua.
3. Semua state/config widget graph dipindahkan ke backend layout dashboard, bukan localStorage:
   - Perluas payload layout dari `string[]` menjadi objek widget entry: `{ id: string; type: string; config?: GraphWidgetConfig }`.
   - `GraphWidgetConfig = { deviceId: string; groups: string[]; interfaces: string[]; rangeMs: number; bucketSeconds: number }`.
   - backend tetap validasi: page dikenal, max widget, tipe dikenal, ID unik, config graph valid (deviceId string, groups array of string, rangeMs/bucketSeconds dari enum yang diizinkan). Jangan tambah migrasi timestamp manual; gunakan nomor urut migration berikutnya jika skema DB perlu diubah.
4. Satu widget = satu fetch config + satu fetch point. Tidak ada fetch lintas widget. Perubahan widget A hanya menulis entry A.
5. Mode edit: `WidgetBoard` mengelola draft layout; perubahan config widget dilakukan lewat callback yang mengubah entry di draft, bukan menimpa `localStorage` global.
6. Widget graph tetap step-by-step: pilih device → pilih group metric → opsional pilih interface → tampilkan chart + range/interval.

## Backend
1. Perbarui model/service page-layout:
   - Terima array entry widget, bukan array string mentah.
   - Backward compatible: jika request/DB lama berisi string `stats`/`devices`/`health`, konversi ke entry `{id: <type>, type: <type>}` saat baca. `graph:<id>` lama → `{id, type:"graph", config: default}`.
   - Validasi: ID unik (termasuk graph), tipe valid, config graph opsional tapi harus sesuai schema bila ada, jumlah widget ≤ batas existing.
2. Jika perubahan bentuk `widgets` jsonb perlu migrasi, buat migration dengan nomor urut berikutnya; jangan pakai timestamp manual.
3. Update test service: entry valid, legacy string, ID duplikat, config graph invalid, max widget.

## Frontend
1. `frontend/lib/api.ts`:
   - Tipe `DashboardWidgetEntry`, `GraphWidgetConfig`, `PageLayout` baru.
   - `fetchPageLayout` / `savePageLayout` kirim/terima entry.
2. `frontend/components/base/widget-board.tsx`:
   - Generik `T` diganti `entry` berbasis ID; eta API: `widgets: DashboardWidgetEntry[]`, `renderWidget(entry, index, editing)`, `updateWidget(id, patch)` untuk mutation draft.
   - Pindahkan kontrol add/reorder/delete ke ID entry agar widget graph dengan tipe sama tetap unik.
   - `labelFor`/`labels` disesuaikan ke `entry.type`.
3. `frontend/components/dashboard/dashboard.tsx`:
   - Ganti `BoardWidget = string` dengan `DashboardWidgetEntry`.
   - `normalize`: konversi legacy string; grant ID unik unik untuk `"graph"` (bukan `"graph:default"`).
   - Render `DashboardGraph` dengan `entry.id` + `config={entry.config}` + `onConfigChange={(patch) => updateWidget(entry.id, {config: {...config, ...patch}})}`. Saat editing, mutation masuk draft; saat non-edit, baca config dari saved entry.
4. `frontend/components/dashboard/dashboard-graph.tsx`:
   - Hapus `localStorage`, `readConfig`, `storageKey`, `update()` yang menulis storage.
   - Config masuk via props; semua perubahan (`toggleGroup`, `toggleInterface`, `changeRange`, `changeBucket`, reset) memanggil `onConfigChange`.
   - Stabilkan efek: jangan pakai `selectedGroups` array sebagai dep. Pakai `selectedKey = config.groups.join(",")` yang sudah dibuat, atau `useMemo` dengan `selectedKey`. Pisahkan efek metadata (device change) dan efek fetch point (device/groups/range/bucket/interface change).
   - Tambah `cancelled` guard sudah ada; pertahankan. Empty group jangan fetch.
   - Simpan interface choice dari `config.interfaces` + device config; jangan baca storage.
5. Preset graph:
   - Daftar preset = metric group dari `fetchAvailableMetrics(deviceId)`, label memakai `group.label` yang sudah ada.
   - Mapping builder existing tetap: system/cpu/memory/health/olt/other + interface khusus. Tidak menambah builder baru.
6. `frontend/app/dashboard/page.tsx`: tidak diubah. Tetap shell + `<Dashboard />`.

## Failure Modes & Risiko
- Layout lama berisi `"graph"` banyak → wajib di-normalize ke ID unik sebelum render; kalau tidak, semua widget memakai config yang sama.
- Backend menolak ID duplikat; frontend harus menjamin ID unik saat create + normalize.
- Perubahan config saat `editing` harus masuk draft; jangan langsung menimpa layout tersimpan sebelum Save.
- Select/range controls di `metric-range-controls.tsx` memakai id HTML statik (`graph-range-label`, `graph-interval-label`). Jika beberapa widget graph dirender bareng, ID DOM duplikat. Perbaiki dengan prefix unik per widget (prop `idPrefix`) di komponen itu; ini perubahan aman dan tidak mengubah `/graph`.

## Validasi
- Backend: `go test ./...` dari `backend/`.
- Frontend: `npm run typecheck`, `npm run lint`, `npm run build` dari `frontend/` (baca guide Next.js di `frontend/node_modules/next/dist/docs/` sebelum edit komponen, sesuai `frontend/AGENTS.md`).
- Manual:
  1. Tambah 2 widget graph; konfigurasi device/group/range berbeda pada tiap widget.
  2. Refresh browser → konfigurasi tiap widget tetap berbeda.
  3. Edit layout → hapus widget graph pertama → widget kedua tidak berubah.
  4. Reorder widget graph → config tidak tertukar.
  5. Buka `/graph` → tidak ada perubahan fungsi.
  6. Legacy `"graph"` di layout lama → otomatis jadi satu widget graph dengan ID unik, bukan konflik `default`.

## Sengaja Tidak Dilakukan
- Tidak menambah library drag/resize atau dependency baru.
- Tidak membuat migrasi manual timestamp.
- Tidak mengubah builder/chart yang dipakai `/graph` kecuali `idPrefix` aksesibel di range controls.
- Tidak menambah agregasi fleet lintas device; fokus preset metric graph per widget.

## Catatan `graphify`
Rencana ini berangkat dari query graph: widget dashboard sudah ada di `Dashboard()`, `WidgetBoard`, `DashboardGraph`, `ChartGrid`, dan builder `buildSystemCharts`/`buildCpuCharts`/dst. Masalah bukan "widget belum ada", melainkan identitas + state widget graph yang belum terisolasi.
