# CRUD Devices — Frontend

## Konteks

- "Device" di frontend = `Target` di backend. API CRUD **sudah lengkap**, tidak perlu perubahan backend/migrasi:
  - `GET /api/targets`, `GET /api/targets/{id}`
  - `POST /api/targets` (201), `PUT /api/targets/{id}` (full replace), `DELETE /api/targets/{id}` (204)
  - Error: `{ "error": string }` — 400 validasi, 404 not found.
- `frontend/lib/api.ts` sudah punya tipe `Target`, `Device`, `fetchDevices()` (targets + status dari metrics). Hanya read; belum ada mutasi.
- `frontend/app/devices/page.tsx` ada tapi **kosong (0B)**. `frontend/components/devices/` kosong.
- Pola UI yang dipakai: `components/base/layout.tsx` (dashboard) — Header + Sidebar + tabel Tailwind, polling 10s, badge status. Ikuti pola ini.
- UI kit: hanya `components/ui/button.tsx` yang ada. `@base-ui/react` + `shadcn` (v4, varian base-ui) + `components.json` sudah terpasang.
- **Next.js 16.4.6** — `frontend/AGENTS.md` mewajibkan baca dokumen relevan di `frontend/node_modules/next/dist/docs/` sebelum menulis kode (API bisa beda dari versi lama).

## Keputusan

- Halaman `/devices`: tabel device (nama, host, kind, status, interval, enabled, aksi Edit/Delete) + tombol "Add device". Reuse `fetchDevices()` untuk status; polling 10s seperti dashboard, jeda polling saat modal terbuka agar form tidak tertimpa.
- Modal form create/edit: satu komponen dialog di `components/devices/`, mode ditentukan dari prop `device` (null = create).
- Delete: dialog konfirmasi kecil (nama device ditampilkan), bukan `window.confirm`.
- Kind didukung: **icmp, snmp, script** (semua yang divalidasi backend). Field config per kind:
  - icmp: `host` (wajib), `count` (opsional 1–20), `size` (opsional 24–65500)
  - snmp: `host` (wajib), `version` (select `1`/`2c`, default `2c`; v3 ditolak backend), `community` (wajib), `groups` (checkbox: system, cpu, memory, interfaces, health), `interfaces` (opsional, input dipisah koma)
  - script: `path` (wajib), `args` (opsional, dipisah koma), `env` di luar scope form (lihat catatan preservasi config)
- Field umum: `name` (wajib), `interval_seconds` (default 60), `timeout_seconds` (default 10), `enabled` (switch, default true).
- **PUT mengganti config seluruhnya** → saat edit, spread config asli lalu timpa field yang dikelola form, supaya key tak dikenal (mis. `env` pada script) tidak hilang.
- Validasi client minimal mirror backend (name/host/community/path wajib, range count/size); error 400 dari server tetap ditampilkan di form.
- Tidak ada search/filter/pagination/bulk action — YAGNI, jumlah device kecil.

## Tugas berurutan

1. **Baca docs Next.js** yang relevan (client components, app router page) di `frontend/node_modules/next/dist/docs/` sesuai AGENTS.md.
2. **Tambah komponen UI via shadcn CLI** (workdir `frontend`): `npx shadcn@latest add dialog input select checkbox switch label` — sesuaikan nama komponen yang tersedia di registry base-ui; jangan tambah dependensi baru manual.
3. **`frontend/lib/api.ts`** — tambah helper mutasi generik (satu fungsi `send<T>(method, path, body?)` yang reuse penanganan error `get`), lalu export:
   - `createDevice(input): Promise<Target>` → POST `/api/targets`
   - `updateDevice(id, input): Promise<Target>` → PUT `/api/targets/{id}`
   - `deleteDevice(id): Promise<void>` → DELETE (204, jangan parse JSON body kosong)
   - Tipe `DeviceInput` = pick field yang dikirim (`name, kind, config, interval_seconds, timeout_seconds, enabled`); perluas tipe `config` agar mencakup field snmp/icmp/script.
4. **`frontend/components/devices/device-form-dialog.tsx`** (`"use client"`):
   - Props: `open`, `onOpenChange`, `device: Device | null`, `onSaved: () => void`.
   - State form lokal, reset dari `device` saat dialog dibuka; select kind mengubah field config yang tampil.
   - Submit: validasi client → `createDevice`/`updateDevice` → `onSaved()` + tutup; gagal → tampilkan pesan error server di dalam dialog, dialog tetap terbuka, data form tidak hilang.
   - Tombol submit disabled + label loading selama request; cegah double submit.
5. **`frontend/components/devices/device-delete-dialog.tsx`**:
   - Props: `device: Device | null`, `onOpenChange`, `onDeleted`.
   - Konfirmasi → `deleteDevice` → `onDeleted`; 404 (sudah terhapus pihak lain) diperlakukan sukses + refresh; error lain ditampilkan.
6. **`frontend/app/devices/page.tsx`** (`"use client"`):
   - Struktur seperti `components/base/layout.tsx`: Header + Sidebar + main; tabel device reuse gaya dashboard (status badge, relative time boleh disalin kecil-kecilan atau cukup kolom status).
   - Load via `fetchDevices()` + polling 10s (skip saat ada modal terbuka); tombol Refresh manual.
   - Tombol "Add device" + kolom aksi per baris (Edit, Delete) memakai `Button` yang ada.
   - Setelah mutasi sukses: reload daftar segera.
   - Empty state ("Belum ada device" + CTA tambah), loading state, error banner seperti dashboard.
7. **Cek navigasi**: pastikan `components/base/sidebar.tsx` punya link ke `/devices`; tambah jika belum ada.

## Risiko / mode gagal

- Polling menimpa state saat modal terbuka → jeda polling selama modal terbuka.
- PUT full-replace menghilangkan key config tak dikenal → spread config asli saat edit.
- Device terhapus concurrent → 404 pada edit: tampilkan error + refresh; pada delete: anggap sukses.
- Registry shadcn base-ui mungkin memakai nama komponen berbeda (mis. `switch` vs `checkbox`) → sesuaikan saat CLI, jangan paksa komponen yang tidak ada.

## Validasi

- `npm run typecheck` dan `npm run lint` di `frontend` — lulus.
- `npm run build` — lulus.
- Manual dengan backend jalan (`go run .` di `backend`, :8080):
  1. Create device icmp (host isi) → muncul di tabel, status unknown lalu up/down.
  2. Create snmp tanpa community → error validasi tampil di form.
  3. Edit nama + interval → tabel ter-update; cek config key tambahan tidak hilang.
  4. Toggle enabled → poller berhenti/jalan sesuai.
  5. Delete → hilang dari tabel; delete device yang sudah dihapus tab lain → tidak error fatal.
- Setelah implementasi selesai, jalankan `graphify update .` bila graf sudah dibangun (aturan skill graphify).

## Di luar scope

- Perubahan backend, migrasi DB, auth.
- Form env untuk script kind (config `env` tetap dipreservasi saat edit, hanya tidak diedit via UI).
- Search/filter/pagination, bulk actions, halaman detail device.
