# Rencana: Dashboard Widget yang Dapat Disesuaikan

## Tujuan
Dashboard memuat susunan widget dari DB saat dibuka. User bisa tambah, hapus, dan naik/turunkan widget, lalu simpan. Layout global (auth Basic saat ini satu akun). Tanpa dependency baru.

## Keputusan
- Widget tersedia: `stats` (Total/Up/Down/Unknown), `devices` (tabel status device), `health` (snapshot `/api/monitoring`).
- Susunan disimpan sebagai array string, contoh: `["stats","devices","health"]`. Judul widget tetap mengikuti tipe.
- Tanpa drag library. Kontrol add/remove/up/down memakai tombol native; label aksesibel + focus ring terlihat.
- Tanpa `user_id`. Satu baris layout global.
- Tidak dimasukkan: grafik metrik, resize kolom, mode multi-user, per-device filter. Tambah jika dibutuhkan.

## Benturan dengan kode saat ini
- `frontend/app/dashboard/page.tsx` hanya membungkus `<AuthGuard><Layout /></AuthGuard>`.
- `frontend/components/base/layout.tsx` menggabungkan shell + fetch device 10 detik + 4 stat card + tabel device. Perlu dipecah: shell tetap, data/widget pindah ke komponen dashboard.
- Pola backend sudah jelas: migration goose di `backend/migrations/*.sql` (embed otomatis), `models` → `services` → `controllers`, route diauthorize di grup `/api`.

## Backend

1. Migration baru `backend/migrations/00006_dashboard_layout.sql` (nomor urut berikutnya; **jangan** pakai timestamp manual):
   - `CREATE TABLE dashboard_layout (id boolean PRIMARY KEY DEFAULT true CHECK (id), widgets jsonb NOT NULL DEFAULT '[]'::jsonb, updated_at timestamptz NOT NULL DEFAULT now());`
   - Seed default: `INSERT INTO dashboard_layout (widgets) VALUES ('["stats","devices","health"]') ON CONFLICT (id) DO NOTHING;`
   - `Down`: `DROP TABLE IF EXISTS dashboard_layout;`
2. `backend/models/dashboard_layout.go`:
   - Struct `DashboardLayout { Widgets []string; UpdatedAt time.Time }`.
   - `GetDashboardLayout(ctx)`: baca satu baris; scan `jsonb` ke `[]byte` lalu `json.Unmarshal`; jika tidak ada baris (edge: DB lola seed) kembalikan default `[]string{"stats","devices","health"}`.
   - `SaveDashboardLayout(ctx, []string)`: `INSERT ... ON CONFLICT (id) DO UPDATE SET widgets=..., updated_at=now() RETURNING ...`.
3. `backend/services/dashboard_layout.go`:
   - Daftar tipe valid: `stats`, `devices`, `health`.
   - `Validate` / `Save`: tolak `nil` → array kosong, tolak > 20 widget, tolak duplikat tipe, tolak tipe tidak dikenal. Error pakai pola `ValidationError` yang ada.
   - `Get` mengembalikan default bila kosong.
4. `backend/controllers/dashboard_layout.go`:
   - `GET /api/dashboard-layout` → 200 `{widgets, updated_at}`.
   - `PUT /api/dashboard-layout` → body `{widgets: string[]}` (decodeJSON sudah `DisallowUnknownFields` + batas 1MB), validasi service, 200 layout tersimpan; 400 untuk invalid.
5. `backend/controllers/router.go`:
   - Tambah `DashboardLayout *services.DashboardLayoutService` ke `Server`.
   - Daftarkan route di dalam grup `/api` yang sudah Basic-auth.
6. `backend/main.go`: inisialisasi service dengan `st`.

## Frontend

1. `frontend/lib/api.ts`:
   - Tipe `DashboardWidgetType = "stats" | "devices" | "health"`, `DashboardLayout`.
   - `fetchDashboardLayout(): Promise<DashboardLayout>` → `GET /api/dashboard-layout`.
   - `saveDashboardLayout(widgets: DashboardWidgetType[]): Promise<DashboardLayout>` → `PUT`.
2. `frontend/app/dashboard/page.tsx`:
   - Ikuti pola `app/graph/page.tsx`: AuthGuard + Header + Sidebar + `<main>` + `<Dashboard />`. Jangan `"use client"` di page.
3. `frontend/components/base/layout.tsx`:
   - Sederhanakan jadi shell header/sidebar bila masih dipakai rute lain; pindahkan logika device ke `Dashboard`. Cek referensi `<Layout />` sebelum menghapus.
4. `frontend/components/dashboard/dashboard.tsx` (`"use client"`):
   - State: `widgets` (dari API), `draft` (saat edit), `editing`, `loading`, `error`, `saving`.
   - Fetch layout sekali saat mount. Saat editing: kontrol Add widget (tipe yang belum ada), hapus per widget, naik/turun; tombol Save/Cancel. Save kirim array; error disimpan dan draft tetap ada. Cancel kembalikan ke layout tersimpan.
   - Fetch device via satu `useEffect` polling 10 detik (logika dari `Layout`), dipass ke `DeviceStats` + `DeviceTable`. Hindari dua komponen fetch `/api/targets` + `/api/metrics/latest` terpisah.
   - Refresh manual tetap ada.
   - Render widget sesuai urutan array. Jika array kosong: empty state + tombol edit.
5. `frontend/components/dashboard/widgets.tsx` (atau file kecil per widget bila lebih rapi):
   - `DeviceStats`: 4 kartu existing, props `devices`.
   - `DeviceTable`: tabel existing, props `devices`, `loading`, `stale`, `error`.
   - `HealthWidget`: fetch `/api/monitoring` via `fetchMonitoring`, tampilkan status server/DB/poller ringkas; error per widget tidak menggagalkan widget lain.
   - Gunakan token warna existing (`bg-background`, `text-muted-foreground`, emerald/red). Ikon Lucide dengan `aria-hidden`, tombol ikon punya `aria-label`.
6. UX terverifikasi dari skill:
   - Setiap kontrol (termasuk tombol naik/turun/hapus) punya focus ring `focus-visible:ring-2 ...`.
   - Status select/disabled jelas. Tidak ada auto-rotating content.

## Validasi
- Backend: `go test ./...` dari `backend/`; tambah test service untuk valid tipe, tipe invalid, duplikat, >20, dan default empty. Cek test controller mengikuti pola `auth_test.go` bila perlu.
- Frontend: `npm run typecheck`, `npm run lint`, `npm run build` dari `frontend/`.
- Manual: buka dashboard → urutan default stats/devices/health; edit → tambah/hapus/reorder → Save → refresh browser → urutan sama; hapus semua → empty state → tambah lagi; PUT tipe invalid → 400; 401 → logout seperti API lain; jam 10 detik → device tetap refresh.
- Implementer wajib baca guide Next.js di `frontend/node_modules/next/dist/docs/` sebelum mengubah komponen (see `frontend/AGENTS.md`).

## Risiko / Catatan
- `decodeJSON` menolak field tambahan: payload frontend harus persis `{widgets}`.
- `jsonb` scan ke `[]string` rawan error di pgx; pakai `[]byte` + `json.Unmarshal` seperti direncanakan.
- Migration default row aman untuk DB existing; `ON CONFLICT DO NOTHING` tidak menimpa layout yang sudah disimpan.
- Perubahan `Layout` berpotensi menyentuh halaman lain; cari referensi dulu, jangan hapus komponen yang masih dipakai.
