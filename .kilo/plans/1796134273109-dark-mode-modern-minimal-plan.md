# Dark Mode Modern Minimal — Zentmonitor Frontend

## Context

User: tampilan dark mode saat ini kurang nyaman, kurang modern. Ingin modern + minimal
namun tetap nyaman. Mode **during** (terapkan saat implementasi). Pertahankan glassmorphism
dikurangi sedikit. Preferensi warna **biru**.

Stack (verified): Next.js 16.4.6, React 19, Tailwind v4, shadcn, next-themes (custom
provider), recharts, lucide-react. Dark = default (`:root` di `globals.css`), `.light` = light.
Toggle via `components/theme-provider.tsx` (localStorage + tombol "d").

Masalah dark saat ini (root cause):
- Grid background 40px di `body` (`--grid-line`) → bikin bising, kurang minimal.
- `glass` (blur 12px) dipakai di **semua** card/page → over-glass, melanggar R-10 dose cap.
- `glow-primary` di button + logo + hover card → glow di mana-mana (R-13).
- `--radius: 0.75rem` + `--radius-xl: 1.05rem` → terlalu bulat, kurang modern-minimal.
- `muted-foreground oklch(0.68 0.02 260)` borderline contrast; border 12% terlalu tipis.
- Heading pakai `font-mono` (Noto Sans di-set tapi mono dipakai untuk h1-h3) → kurang bersih.

## Decisions (resolved)

- Mode: during. Light/dark toggle **dipertahankan** (R-21/R-34: dua mode harus jalan).
- Glassmorphism: dipertahankan tapi dikurangi (card biasa solid, glass hanya untuk
  header/sidebar/overlay — 1-2 elemen, R-10).
- Warna: biru dipertahankan sebagai primary, dinaikkan sedikit saturasi/kecerahan untuk dark.
- Font heading: ganti dari mono ke sans (Figtree/Noto Sans) untuk look minimal modern.
- Grid background: dihapus (R-07).
- Tidak menambah dependency baru. Semua via `globals.css` + utility class.

## Affected files

- `frontend/app/globals.css` — token dark+light, radius, glass/glow utility, body grid.
- `frontend/components/base/header.tsx` — glass header tetap, glow logo dikurangi.
- `frontend/components/base/sidebar.tsx` — glass sidebar tetap, active-state lebih bersih.
- `frontend/components/ui/button.tsx` — glow default → ring halus.
- `frontend/components/dashboard/widgets.tsx` — glass card → solid, hover glow → border.
- `frontend/components/ui/select.tsx`, `dialog.tsx` — popover/overlay glass dipertahankan (overlay = 1-2 elemen, OK).
- Page-level `glass` (availability/corporates/users/devices/credentials/monitoring/login/graph) → ganti ke solid card.

## Task list (ordered)

1. **globals.css — dark tokens** (`:root`):
   - `--background: oklch(0.14 0.02 255)` (naik dari 0.12, kurangi bising).
   - `--card: oklch(0.18 0.025 255)`, `--popover` sama.
   - `--primary: oklch(0.62 0.19 255)` (biru lebih jenuh), `--ring` ikut primary.
   - `--muted-foreground: oklch(0.72 0.015 255)` (naikkan kontras ≥4.5:1).
   - `--border: oklch(1 0 0 / 14%)`, `--input: oklch(1 0 0 / 10%)`.
   - `--sidebar: oklch(0.16 0.02 255)`.
   - Hapus `--grid-line` (atau set transparent).
2. **globals.css — light tokens** (`.light`): samakan arah (primary biru `oklch(0.55 0.18 255)`, border 14%, muted-fg 0.5). Pastikan kontras light tetap OK.
3. **globals.css — radius**: `--radius: 0.625rem` (turun dari 0.75). `--radius-xl` ikut turun otomatis.
4. **globals.css — body**: hapus `background-image` grid + `background-size` + `background-attachment`. Sisakan `bg-background text-foreground`.
5. **globals.css — glass utility**: kurangi blur 12px→8px, opacity 78%→82% (lebih solid). Pertahankan untuk header/sidebar/overlay.
6. **globals.css — glow-primary**: kurangi jadi `0 0 0 1px primary/25%` saja (hapus shadow besar). Atau hapus total dari button.
7. **globals.css — heading font**: `h1,h2,h3 { @apply font-sans; }` (ganti dari font-mono).
8. **header.tsx**: logo `glow-primary` → hapus (cukup bg-primary). Header tetap `backdrop-blur-xl` (glass overlay, OK).
9. **sidebar.tsx**: active-state `shadow-[inset_2px...]` → `bg-primary/10 text-primary` saja (lebih bersih). Sidebar tetap glass.
10. **button.tsx**: variant default `glow-primary hover:...` → `hover:bg-primary/90` + `focus-visible:ring-2 ring-ring`.
11. **widgets.tsx**: `rounded-xl glass` → `rounded-xl bg-card border border-border`; hover `glow-primary` → `hover:border-primary/40`.
12. **Page-level glass** (availability/corporates/users/devices/credentials/monitoring/login/graph card/chart): `glass` → `bg-card border border-border`. Login card boleh tetap glass (1 elemen hero, OK).
13. **select.tsx / dialog.tsx**: biarkan (overlay = pengecualian R-10).
14. **Validasi**: `npm run build` + `npm run lint` + `npm run typecheck`. Klik tiap halaman di dark & light, cek kontras, cek 375px, cek reduced-motion, cek keyboard focus.

## Risks

- Kontras light bisa turun saat menaikkan border opacity — verifikasi 4.5:1.
- Menghapus grid bisa membuat background terasa kosong — kompensasi dengan card solid + border.
- next/font sudah load Noto Sans; heading sans tidak butuh perubahan layout.tsx (font-sans var sudah ada).

## Validation

- `cd frontend && npm run build && npm run lint && npm run typecheck` — zero error.
- Manual: toggle dark/light (tombol + "d"), tiap route (/dashboard,/devices,/graph,/monitoring,/credentials,/users,/corporates,/availability,/login), 375px, Tab focus terlihat, prefers-reduced-motion.
- Kontras: hitung manual / contrast checker untuk muted-fg vs bg di kedua mode.

## Out of scope

- Ganti backend, API, atau struktur data.
- Menambah dependency baru.
- Redesign layout informasi (hanya visual/theme).