# Plan: Halaman Graph (time-series metrics) — page tipis, komponen terpisah

## Goal
Halaman `/graph` menampilkan graph time-series metrics per device. Semua UI graph lives di `frontend/components/graph/graph.tsx`; `frontend/app/graph/page.tsx` hanya komposisi page (shell + render `<Graph />`), tanpa logic data/campuran UI lain.

## Keputusan (sudah dikonfirmasi user)
- Library chart: **Recharts** (install `recharts@^3`, kompatibel React 19.3).
- Halaman berisi **device picker + metric picker + range waktu** (1h / 6h / 24h, default 1h), lalu chart.
- Komponen `Graph` self-contained (`"use client"`): picker, fetch, transform, chart, states — semua di `components/graph/graph.tsx`. Page tidak fetch apa-apa.

## Konteks codebase (verified)
- Stack: Next.js **16.4.6** (App Router), React 19.3, Tailwind v4, shadcn style `base-luma` (**@base-ui/react**, BUKAN Radix). `components.json` ada.
- `frontend/app/globals.css` sudah punya token `--chart-1`..`--chart-5` (light+dark) → pakai langsung untuk stroke line, dark mode otomatis ikut `next-themes`.
- API client: `frontend/lib/api.ts` — helper `get<T>`, type `Metric` (`target_id, metric, value, labels?, ts, display?, display_value?`), `fetchDevices()` sudah ada (gabung `/api/targets` + `/api/metrics/latest`).
- Backend endpoints (tanpa perubahan backend):
  - `GET /api/targets`
  - `GET /api/metrics/latest?target_id=` → untuk daftar nama metric yang tersedia per device
  - `GET /api/metrics?target_id=&metric=&from=&to=&limit=` → time-series, `from/to` RFC3339, urut **ts DESC**, limit default 1000 max 5000.
- Pola shell dashboard: `Header` + `Sidebar` + `<main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">` (lihat `components/base/layout.tsx`). `Layout` existing adalah full-dashboard, bukan shell generik — jangan reuse untuk graph.
- `components/base/sidebar.tsx`: submenu dirender `index === 0 ? <Link> : <span>Soon</span>`.
- **AGENTS.md wajib**: Next 16.4.6 ada breaking changes dari training data — implementer HARUS baca `frontend/node_modules/next/dist/docs/` sebelum menulis code.

## Tasks (berurutan; yang paralel ditandai)

### 1. Install dependency (paralel dengan 2 & 5)
```bash
npm install recharts
```
di `frontend/`. Pastikan major v3 (React 19 support). Jangan pakai `npx shadcn add chart/select` — registry base-luma pakai base-ui, dan wrapper chart shadcn tidak perlu (YAGNI: recharts langsung + token `--chart-*` yang sudah ada).

### 2. `frontend/lib/api.ts` — tambah 2 fungsi (paralel dengan 1 & 5)
- `fetchLatestMetrics(targetId: string): Promise<Metric[]>` → `get("/api/metrics/latest?target_id=...")`, validasi array (pola `fetchDevices`).
- `fetchMetrics(params: { targetId: string; metric: string; from: string; to: string; limit?: number }): Promise<Metric[]>` → `GET /api/metrics` dengan query di-encode (`URLSearchParams`), validasi array.
-Reuse type `Metric` & helper `get<T>` yang ada. Jangan duplikasi baseUrl/error handling.

### 3. `frontend/components/graph/graph.tsx` — komponen utama (depends 1+2)
Satu file, `"use client"`, export `Graph`. Sub-komponen kecil internal file yang sama (jangan pecah file baru kecuali file > ~300 baris).

**State & alur data:**
1. Mount: `fetchDevices()` → isi dropdown device. Auto-pilih device pertama.
2. Ganti device: `fetchLatestMetrics(targetId)` → derive nama metric unik (`[...new Set(m.map(x => x.metric))]`) → dropdown metric. Auto-pilih metric pertama.
3. Ganti device/metric/range: `fetchMetrics({ targetId, metric, from: new Date(Date.now() - rangeMs).toISOString(), to: new Date().toISOString(), limit: 5000 })`.
4. Transform: sort `ts` **ascending** (API return DESC); group per label-set (key = `JSON.stringify(labels ?? {})`, khusus `ifIndex` cukup key `ifIndex` seperti dedupe backend) → satu `<Line>` per series; nama legend dari `labels.name` / `ifIndex` / fallback nama metric.
5. Tombol Refresh manual (pola tombol dashboard, icon `RefreshCw`). **Tanpa auto-polling** (out of scope).

**UI:**
- Picker: native `<select>` ber-`<label htmlFor>` + styling Tailwind mengikuti tombol existing (`rounded-md border bg-background px-3.5 py-2 text-sm ... focus-visible:ring`). Native = accessible, nol dependency baru.
- Range: grup 3 tombol (1h/6h/24h) dengan state aktif (`bg-primary/10 text-primary`).
- Chart: `ResponsiveContainer` (tinggi ~360) → `LineChart` → `CartesianGrid` + `XAxis` (ts number, tick format jam lokal `Intl.DateTimeFormat`) + `YAxis` (`tickFormatter` `Intl.NumberFormat` compact) + `Tooltip` (pakai `display_value` bila ada) + `Legend` + `Line dot={false} strokeWidth={2}` per series, stroke `var(--chart-1)`..`var(--chart-5)` (cycle). Axis/tick stroke `var(--muted-foreground)`.
- Card pembungkus: `rounded-xl border bg-background shadow-xs` + header judul (nama device + metric), konsisten dashboard.
- States: loading (teks "Loading…" / skeleton sederhana), error (banner merah pola dashboard, pertahankan chart lama bila ada = stale), empty ("Belum ada data untuk rentang ini").
- Guard fetch overlap: pola `useRef fetching` seperti `layout.tsx`; abort/ignore respons basi saat pilihan ganti cepat (bandingkan key request terakhir).

### 4. `frontend/app/graph/page.tsx` — page tipis (depends 3)
Server component, tanpa fetch:
```tsx
import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { Graph } from "@/components/graph/graph"

export const metadata = { title: "Graph | Zentmonitor" }

export default function Page() {
  return (
    <div className="min-h-svh bg-muted/30">
      <Header />
      <div className="flex">
        <Sidebar />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">
          <div className="mx-auto w-full max-w-[1600px] space-y-7">
            <Graph />
          </div>
        </main>
      </div>
    </div>
  )
}
```
Tidak ada logic data di page. (Ekstraksi shell generik dari `layout.tsx` = out of scope, jangan refactor dashboard.)

### 5. `frontend/components/base/sidebar.tsx` — link navigasi (paralel dengan 1 & 2)
- Tambah `{ label: "Graph", href: "/graph" }` ke array `submenus`.
- Ubah kondisi render dari `index === 0` ke `item.href.startsWith("/")` supaya Dashboard & Graph jadi `<Link>`, sisanya tetap "Soon". Styling link existing dipakai apa adanya.

## Failure modes & mitigasi
- API mati → banner error + data stale dipertahankan (pola dashboard).
- Device tanpa metric → dropdown metric kosong + empty state, bukan crash.
- Respons bukan array → throw di `lib/api.ts` (pola existing).
- Limit 5000 terpotong untuk 24h × banyak interface → diterima untuk v1; catatan: data terpotong = titik terlama hilang (query DESC). Upgrade path: downsampling endpoint backend, di luar scope.
- Recharts v3 API beda dari contoh v2 di internet → ikuti docs v3 saat implement.

## Validasi
1. `npm run typecheck`, `npm run lint`, `npm run build` di `frontend/` — semua lolos.
2. Manual (backend jalan + `npm run dev`): buka `/graph` dari link sidebar → pilih device → pilih metric → chart ter-render; ganti range 1h/6h/24h → data berubah; Refresh jalan.
3. Toggle dark mode → warna chart/axis ikut token, teks terbaca.
4. Matikan backend → banner error muncul, UI tidak crash; nyalakan lagi → Refresh pulih.
5. Device tanpa data → empty state tampil.
6. Keyboard: select & tombol range focusable, focus ring terlihat.

## Out of scope
Auto-polling, zoom/brush, multi-metric per chart, threshold/alert line, perubahan backend, refactor shell dashboard, SSR chart.

## Catatan eksekusi
- Task 1, 2, 5 independen → boleh dikerjakan sub-agent paralel; 3 tunggu 1+2; 4 tunggu 3.
- Baca `frontend/node_modules/next/dist/docs/` dulu (amanat AGENTS.md Next 16.4.6).
- Tidak ada migrasi DB — murni frontend.
