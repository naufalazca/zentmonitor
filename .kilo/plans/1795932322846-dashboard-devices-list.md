# Dashboard Devices (read-only) — Next.js frontend

## Context (verified)
- Frontend = **Next.js 16.4.6 + React 19 + Tailwind 4 + shadcn** (`frontend/`), bukan Nuxt. User konfirmasi lanjut Next.js.
- `frontend/AGENTS.md`: Next.js versi ini punya breaking changes — implementer WAJIB baca guide relevan di `frontend/node_modules/next/dist/docs/` sebelum menulis code (client components, env vars, fetch).
- Scaffold: `app/page.tsx` masih placeholder; hanya `components/ui/button.tsx` yang ada.
- Backend Go (chi), default `:8080` (`HTTP_ADDR`), CORS dev `*` sudah aktif.

## API contract (jangan diubah)
- `GET /api/targets` → `Target[]`: `{id, name, kind: "icmp"|"snmp"|"script", config: {host, ...}, interval_seconds, timeout_seconds, enabled, created_at}`
- `GET /api/metrics/latest` (tanpa `target_id` = semua target) → `Metric[]`: `{target_id, metric, value, labels?, ts, display?, display_value?}`
- Status device: metric `icmp.up` — `1` = up, `0` = down. Tidak ada row `icmp.up` untuk target = **unknown** (belum dipoll / disabled).
- Error shape: `{error: string}` dengan HTTP status non-2xx.

## Decisions
- Scope: **read-only list + status + auto-refresh**. CRUD, discover SNMP, detail metrics per-device, charts = out of scope (plan terpisah sudah ada di `.kilo/plans/`).
- Fetch client-side (`"use client"` + `setInterval` ~10s). Bukan SSR: data live, backend lokal, hindari coupling build-time ke backend.
- Base URL: `process.env.NEXT_PUBLIC_API_BASE_URL`, fallback `http://localhost:8080`. Tambah `.env.local.example` berisi satu baris itu (file example boleh; `.env.local` asli jangan di-commit).
- Tanpa dependency baru. Fetch native + komponen shadcn yang sudah ter-setup (tambah `table`/`card`/`badge` via CLI shadcn yang sudah ada di deps, atau markup Tailwind sederhana — pilih yang paling sedikit file).
- Tanpa state library; `useState` + `useEffect` cukup.

## Tampilan
Halaman utama (`app/page.tsx`):
1. Header "Devices" + ringkasan hitungan: total / up / down / unknown.
2. Tabel devices: **Name, Host** (dari `config.host`), **Kind** (badge), **Status** (badge up=hijau / down=merah / unknown=abu, dari `icmp.up`), **Last seen** (ts relatif dari metric terbaru target itu), **Interval**, **Enabled**.
3. States: loading awal (skeleton/spinner sederhana), empty ("Belum ada device"), error fetch (pesan + tombol retry; data lama tetap tampil jika refresh gagal, tandai stale).
4. Auto-refresh 10s, bersihkan interval on unmount. Jangan fetch叠 (skip tick bila fetch sebelumnya masih jalan).

## Tasks (ordered)
1. Baca docs Next.js relevan di `frontend/node_modules/next/dist/docs/` (client components, env).
2. `frontend/lib/api.ts` — tipe `Target`, `Metric`, `DeviceStatus`; `fetchDevices()` menggabungkan `GET /api/targets` + `GET /api/metrics/latest` (2 request paralel), reduce metrics → per-target `{status, lastSeen}`. Validasi response shape minimal; lempar error dengan pesan server (`error` field) bila non-OK.
3. `frontend/app/page.tsx` — ganti placeholder dengan dashboard client component: summary counts + tabel + states + polling 10s.
4. Komponen presentational kecil hanya jika perlu (`components/devices-table.tsx`); badge/status pakai Tailwind langsung, jangan abstraksi berlebih.
5. `frontend/.env.local.example` → `NEXT_PUBLIC_API_BASE_URL=http://localhost:8080`.

## Failure modes
- Backend mati → banner error + retry; jangan crash render.
- Target tanpa metric (baru dibuat / disabled) → status unknown, last seen "—".
- `config` tanpa `host` (kind script) → tampilkan "—".
- Refresh gagal setelah sukses → pertahankan data lama + indikator stale, jangan kosongkan tabel.

## Validation
1. `npm run typecheck` dan `npm run lint` di `frontend/` lulus.
2. Backend jalan (`go run .` di `backend/`, butuh Postgres sesuai config) + `npm run dev` → tabel menampilkan devices dari DB dengan status benar.
3. Matikan backend → banner error muncul, UI tidak crash; nyalakan lagi → pulih tanpa reload.
4. Tidak ada migration baru, tidak ada perubahan backend.

## Out of scope
CRUD device, SNMP discovery UI, halaman detail per-device, charts, auth, WebSocket/SSE (polling cukup untuk sekarang).
