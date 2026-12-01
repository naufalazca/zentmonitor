# ZentMonitor Frontend Redesign Plan

## Context
UI kurang nyaman dilihat. Stack: Next.js 16 (static export) + Tailwind v4 (CSS-based config, no tailwind.config) + shadcn "base-luma" on Base UI + recharts + lucide. Tokens oklch sudah ada di `app/globals.css`. Masalah utama = inkonsistensi visual, warna hardcoded, kepadatan layout, bahasa campur. Tujuan: konsisten, lega, nyaman, tanpa mengubah alur data/API.

## Constraints
- JANGAN ubah API, Go backend, atau alur fetch. Hanya layer presentasi.
- Tailwind v4: edit token via `app/globals.css`, bukan tailwind.config.
- Next.js versi beda dari training — lihat `frontend/node_modules/next/dist/docs/` sebelum tulis kode App Router.
- Pertahankan aksesibilitas yang sudah baik (touch target, sr-only, focus ring, role=alert).
- Bahasa UI: pilih SATU (rekomendasi: Bahasa Indonesia konsisten).

## Decisions (recommended defaults)
- Satu bahasa: Indonesia.
- Status/warning pakai token semantik baru, bukan emerald/red hardcoded.
- Radius diseragamkan ke skala token (`--radius`), buang `rounded-3xl/4xl` bawaan base-luma bila bentrok.
- Tombol pakai `<Button>` di semua tempat, hapus class string duplikat & `focusRing` const.
- Select native diganti `<Select>`.

## Tasks (paralelizable)

### A. Design tokens — `app/globals.css` (do first, blocks B–E)
1. Tambah token semantik status di `:root` & `.dark`: `--success`, `--warning`, `--info`, `--destructive` (sudah ada) + `-foreground` masing-masing, nilai oklch kontras >=4.5:1 (light & dark).
2. Tambah mapping di `@theme inline` → `--color-success` dst agar `bg-success/10 text-success` valid.
3. Seragamkan `--radius` (rekomendasi 0.6rem) dan pastikan skala `--radius-*` konsisten.
4. Verifikasi chart palette pakai `--chart-1..5` (bukan hex).
5. Validasi: `npm run build` sukses, cek kontras light/dark.

### B. Shared primitives (parallel after A)
1. Buat `components/ui/badge.tsx` + `components/status-badge.tsx` (variant: success/warning/destructive/muted) pakai token A.
2. Ganti semua inline status style di `dashboard/widgets.tsx`, `monitoring/monitoring.tsx`, `devices/device-form-dialog.tsx` dengan `<StatusBadge>`.
3. Ganti error banner literal `border-red-500/30...` (≥4 file) jadi variant `<Alert variant="destructive">` atau class token.
4. Ganti class tombol duplikat (`focusRing`, string panjang) di `widget-board.tsx`, `dashboard.tsx`, `dashboard-graph.tsx`, `graph.tsx` → `<Button>`.
5. Ganti native `<select>` di `graph.tsx`, `dashboard-graph.tsx` → `<Select>`.

### C. Charts — `components/graph/chart.tsx` (parallel)
1. Palette series pakai `var(--chart-1..5)` bukan hex `#2563eb`.
2. Empty-state SVG `#dc2626` → `var(--destructive)`.
3. Kurangi kepadatan legend (checkbox+swatch+label+unit+Show/Hide) → lebih ringkas; hapus `w-[640px]` fixed, jadikan responsif penuh.
4. Seragamkan hover shadow (pilih satu level).

### D. Density & layout (parallel)
1. Long-form/spacing: naikkan padding section, longgarkan grid yang padat (`monitoring` storage `lg:grid-cols-4`, stat cards).
2. `device-form-dialog.tsx` (759 baris, 1 modal): pecah jadi sub-section/accordion agar tidak scroll panjang; longgarkan `grid-cols-[1fr_7rem]`.
3. Card shell seragam (`rounded-xl border bg-card p-5`) dipakai konsisten di dashboard/monitoring/graph.

### E. Copy/i18n & polish (parallel)
1. Kumpulkan string campur EN/ID, jadikan Indonesia konsisten ("Edit layout"→"Edit tata letak", "Refresh"→"Muat ulang", dst).
2. Header/sidebar: rapikan hierarki judul & grup nav.
3. Login page selaraskan dengan token baru.

## Validation
- `cd frontend && npm run build` dan `npm run lint` sukses.
- Cek manual light & dark: kontras teks >=4.5:1, status badge terbaca dua mode.
- Cek 375px (mobile) + landscape: tak ada overflow, chart responsif, safe-area.
- Reduced-motion: animasi/transisi tetap aman.
- Semua touch target >=44px, fokus tidak tertutup sticky header.

## Out of scope
- Perubahan API/backend/poller.
- Routing baru atau SSR.
- Menambah dependency baru (cukup yang sudah ada: lucide, recharts, base-ui).

## Notes
- Sub-agent paralel: A dulu (blocking), lalu B/C/D/E bersamaan.
- Migration DB: tidak diperlukan.