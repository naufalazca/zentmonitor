# Batasi Edit Widget Dashboard ke Superadmin Saja

## Tujuan
Widget layout editing (tambah/hapus/reorder/config) hanya untuk role `superadmin`. Manager yang sebelumnya bisa edit kini tidak bisa.

## Konteks
- Layout global per-page (bukan per-user), tidak ada baris per-user. `backend/models/page_layouts.go:32`
- Gate saat ini: frontend `superadmin || manager`, backend `RequireRole(superadmin, manager)`.
- Service `Save` tidak cek role; gate hanya di router. `backend/services/page_layouts.go:71`
- Tidak perlu migrasi DB, tidak perlu sistem baru. Hanya perketat gate 2 tempat.

## Tugas

### 1. Frontend — `frontend/components/dashboard/dashboard.tsx`
- Line 63-64: ubah
  ```ts
  const canEditLayout =
    session?.role === "superadmin" || session?.role === "manager"
  ```
  menjadi
  ```ts
  const canEditLayout = session?.role === "superadmin"
  ```

### 2. Backend — `backend/controllers/router.go`
- Line 88: ubah
  ```go
  r.With(RequireRole(models.RoleSuperadmin, models.RoleManager)).Put("/", s.savePageLayout)
  ```
  menjadi
  ```go
  r.With(RequireRole(models.RoleSuperadmin)).Put("/", s.savePageLayout)
  ```

### 3. (Opsional, cek konsistensi) — halaman lain yang pakai WidgetBoard
- `frontend/app/devices/page.tsx`, `credentials`, `corporates` memakai pola editable/deletable terpisah — TIDAK diubah (di luar scope).
- Hanya dashboard yang diset superadmin-only sesuai permintaan.

## Risiko
- Manager kehilangan kemampuan edit layout dashboard. Pastikan ini memang diinginkan (sudah dikonfirmasi).
- Tidak ada perubahan data; layout tersimpan tetap valid.

## Validasi
1. `cd backend && go build ./...` sukses.
2. Login sebagai manager → tombol "Edit tata letak" tidak muncul di dashboard.
3. Login sebagai superadmin → tombol muncul, edit/simpan berfungsi.
4. (API) PUT `/api/page-layouts/dashboard` dengan token manager → 403; token superadmin → 200.
5. `cd frontend && npm run build` (atau `next build`) sukses.

## Catatan
Tidak ada migrasi, tidak ada file baru. Diff minimal 2 baris.