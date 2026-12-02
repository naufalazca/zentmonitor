# Notes: Rentang Grafik & Interval (bucket) — Batas Aman dan Rencana CAGG

## Current state

Frontend tidak lagi mengirim `bucket_seconds`. Dulu ada `Select` 60/300/600 detik
plus `defaultBucketForRange()` (60s sampai 6 jam, 300s di atasnya), dan nilainya
bisa terkirim kosong — API lalu jatuh ke default 60s dan membalas **27,8 MB /
142.580 titik** untuk satu hari pada target 23 metrik.

Backend sudah punya `effectiveBucket()` yang membatasi ≤ `maxPointsPerSeries = 2000`
titik per seri dan melaporkan hasilnya di header `X-Effective-Bucket-Seconds`.
Karena itu pilihan di klien tidak memberi apa pun selain peluang salah kirim.

Sekarang:

- `fetchMetrics()` (`frontend/lib/api.ts`) tidak mengirim `bucket_seconds`.
- `MetricRangeControls` menerima `rangeMs` + `intervalSeconds` saja dan menampilkan
  nilai header sebagai teks read-only ("otomatis" sebelum respons pertama).
- `GraphWidgetConfig.bucketSeconds` tetap opsional supaya layout/widget lama masih
  termuat; nilainya diabaikan dan dibuang saat save berikutnya.
- Default interval pindah ke backend: `autoBucketFor()` di `models/metrics.go` jadi
  nilai default sekaligus **floor** untuk request eksplisit.

Interval efektif hasil sweep (tanpa `bucket_seconds`), terukur:

| Rentang | Interval | Waktu | Ukuran |
|---|---|---|---|
| 1 jam | 60s | 0,03 s | 287 KB |
| 6 jam | 60s | 0,21 s | 1,7 MB |
| 12 jam | 300s | 0,43 s | 3,5 MB |
| 1 hari | 300s | 1,93 s | 5,6 MB |
| 3 hari | 300s | 5,8 s | 16,9 MB |
| 7 hari | 360s | 6,8 s | 14,6 MB |
| 30 hari | 1296s | 5,6 s | 4,1 MB |

Catatan: 12 jam dan 3 hari terbaca 300s, bukan `span/2000`, karena floor >6 jam menang.

## Batas aman: 7 hari, bukan 30 hari

`maxRange` di `models/metrics.go` masih 30 hari, tapi angka 30 hari di tabel atas
**menipu**: tabel baru berisi 3,2 hari, jadi yang dipotong bukan 30 hari.

Diukur pada hypertable sintetis yang meniru target terberat (97 seri, 1 sampel/menit,
**sudah dikompres** seperti chunk produksi):

| Window | Baris | Bentuk sekarang | Group by ekspresi identitas seri |
|---|---|---|---|
| 1 hari | 140 rb | 1,5 s | — |
| 3 hari | 419 rb | 3,8 s | — |
| 7 hari | 979 rb | 8,1 s | — |
| 30 hari | 4,19 jt | **37 s** | **18,7 s** |

Kompresi tidak menolong: heap tanpa kompresi 35,5 s, hypertable terkompresi 37,4 s.
Biayanya di scan + sort `labels` jsonb, bukan ukuran di disk.

**Kesimpulan: pemakaian harian aman sampai 7 hari. Tombol 30 hari akan terasa 37 detik
begitu data benar-benar 30 hari.** Batas 7 hari ini belum dikunci di kode — sengaja,
supaya bisa dibuka lagi setelah CAGG ada.

## Rencana CAGG 1 jam

Masalahnya: grafik 1 tahun harus membaca ±200 juta baris mentah, karena setiap baris
ikut `GROUP BY`. Bucket besar hanya memotong output, bukan input.

CAGG = tabel ringkasan yang dihitung lebih dulu:

1. **Tabel turunan** `metrics_1h`: satu baris per (target, metrik, seri, jam) dengan
   `avg/min/max/count`. 1 tahun × 8.760 jam × 97 seri ≈ 850 rb baris, bukan 200 juta.
2. **Refresh policy** Timescale mengisi bucket jam yang sudah tutup (mis. tiap 30 menit).
   Bucket berjalan tidak ditulis supaya tidak bolak-balik.
3. **Dua jalur query**: ≤ 7 hari baca `metrics` mentah (resolusi penuh, sudah terbukti
   aman); > 7 hari baca `metrics_1h`. Perubahan di `buildMetricsQuery` + migration +
   policy.

Yang wajib dijaga:

- **Jangan pakai CAGG untuk rentang pendek.** 24 jam = 24 titik. Itu sebabnya dua jalur.
- **Jangan agregasi metrik counter.** `ifInOctets`/`ifOutOctets` kumulatif — `avg` dari
  counter tidak berarti. Simpan `max` + `count` per bucket, hitung rate dari selisih
  `max` antar bucket. Salah di sini = grafik traffic jadi angka sampah yang kelihatan wajar.
- **Jangan bandingkan storage CAGG dengan mentah uncompressed.** CAGG 1 jam ≈ 0,6 GB/tahun
  untuk 11 target; mentah terkompresi ≈ 1,4 GB/tahun. CAGG beli kecepatan, bukan hemat disk.
- **`statement_timeout = 0`** di Postgres ini. Tidak ada yang membunuh query 37 detik;
  penahannya hanya `proxy_read_timeout 600s` di nginx.

## Langkah berikutnya (belum dikerjakan)

Probe CAGG 1 jam sebagai tabel biasa dulu — tanpa migration, tanpa policy — ukur latensi
1 tahun dan benar-tidaknya angka counter, laporkan, baru bangun yang asli. Urutan ini sama
dengan waktu mengukur compression.

Pemicu: tunggu data menginjak 30 hari supaya angka 37 detik terkonfirmasi di data nyata.

## Alternatif murah sebelum CAGG

`GROUP BY target_id, metric, <seriesIdentityExpr>, bucket` lalu ambil labels dengan
`(array_agg(labels ORDER BY ts DESC))[1]` — 37 s → 18,7 s, satu ekspresi, tanpa schema
baru. Masih belum cukup untuk 30 hari, tapi paling murah.

## Kondisi RAM TimescaleDB (diperiksa, bukan temuan)

`anon` 29,7 MB flat di 6 sampel — tidak ada kebocoran. `docker stats` 371 MB =
`anon` 30 MB + `shmem` 335 MB (shared_buffers 512 MB ter-fault bertahap) + `file` 936 MB
page cache. Hit ratio 99,49% pada DB 313 MB. cgroup 984 MB / 2048 MB, `OOMKilled=false`,
0 baris `out of memory`. Garis yang tidak turun itu perilaku normal Postgres.
