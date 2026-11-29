# Dashboard: device list + polled metrics

## Goal
`frontend/app/routes/dashboard.tsx` menampilkan semua devices (targets) beserta data metric terakhir yang sudah ter-poll. **Hanya file ini yang boleh diubah.**

## Fakta codebase (sudah diverifikasi)
- `targets.list()` → `GET /api/targets/` → `Target[]` (id, name, kind, enabled, interval_seconds, config).
- `metrics.latest(targetId)` → `GET /api/metrics/latest?target_id=...` → `Metric[]` (metric, value, display?, display_value?, labels?, ts). Backend `DISTINCT ON (metric, labels)` — satu nilai terbaru per metric/label.
- Helper API sudah ada di `~/lib/api` — tidak perlu file baru, tidak perlu perubahan backend.
- `targets.$id.tsx` masih stub; dashboard jadi satu-satunya tempat melihat data.

## Keputusan desain
- Satu kartu per device (grid existing dipertahankan: `sm:grid-cols-2 lg:grid-cols-3`; kartu metrics bisa lebih lebar — grid boleh tetap, tabel kecil di dalam kartu).
- Header kartu: nama device + badge Enabled/Disabled + `kind`.
- Body kartu: list metric terbaru. Format: label = `display || metric` (+ ringkas labels jika ada, mis. interface), nilai = `display_value || String(value)`, waktu relatif/`ts` kecil (format `toLocaleTimeString`).
- Fetch: `targets.list()` lalu `Promise.allSettled(items.map(t => metrics.latest(t.id)))` — paralel, gagal satu device tidak merusak lainnya.
- State per device: `loading` (skeleton/teks "Loading…"), `error` (teks kecil destructive di kartu itu saja), `empty` ("No data polled yet.").
- Auto-refresh: `setInterval` 10 detik memanggil ulang seluruh fetch (targets + latest), cleanup di unmount. Tidak fetch ulang jika tab hidden (`document.visibilityState`) — opsional, skip jika menambah kompleksitas.
- Error global (targets.list gagal): pertahankan pola existing `role="alert"`.
- Aksesibilitas: teks biasa untuk nilai (bukan warna saja), badge pakai teks, kontras ikut token tema existing (`text-muted-foreground`, `text-destructive`).
- Tanpa chart, tanpa sorting/filter, tanpa komponen baru — YAGNI.

## Langkah implementasi (satu file)
1. Di `dashboard.tsx`, tambah state `Record<string, { loading: boolean; error?: string; data: Metric[] }>` untuk metrics per target id.
2. Ekstrak fungsi `load()` di dalam komponen: fetch targets, set items, lalu `Promise.allSettled` latest per target; update state per id (fulfilled → data, rejected → error message).
3. `useEffect`: panggil `load()` sekali + `setInterval(load, 10_000)`; return cleanup `clearInterval`.
4. Render kartu: header existing + di bawahnya list metric (`<dl>` atau baris flex label/value + ts). Tampilkan state loading/error/empty per device.
5. Import tambahan hanya dari modul yang sudah ada: `metrics` dari `~/lib/api`, type `Metric` dari `~/types/api`.

## Validasi
- `npm run dev` di `frontend/` (atau script yang ada di package.json), backend jalan di `localhost:8080`.
- Skenario: (a) tidak ada target → EmptyState; (b) target tanpa data poll → "No data polled yet."; (c) backend mati → alert global; (d) satu target error latest → kartu lain tetap tampil; (e) data muncul dan ter-update tiap 10 dtk tanpa reload.
- Cek typecheck/build frontend (`npm run build` / `tsc` sesuai script repo).

## Risiko / catatan
- Banyak target = N request latest paralel tiap 10 dtk; acceptable untuk skala sekarang. Upgrade path: endpoint batch latest di backend bila jumlah device besar (di luar scope).
- `display`/`display_value` sudah dihitung backend (`withDisplay`) — frontend tidak perlu format unit sendiri.
