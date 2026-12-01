# Stabilkan warna seri grafik

## Tujuan
Di `frontend/components/graph/chart.tsx`, warna seri harus tetap sama meski interface, urutan data, atau jumlah seri berubah. `ifIn*` (download) hijau dan `ifOut*` (upload) merah. Berlaku juga untuk metrik error sesuai keputusan pengguna.

## Implementasi
1. Ganti pemilihan `colors[index % colors.length]` di grafik dan legend dengan satu pemetaan warna bersama berdasarkan `Series`/identitas metrik.
2. Tetapkan `ifIn*` ke token hijau sukses dan `ifOut*` ke token merah destruktif; pengecekan prefix spesifik agar tidak mengklasifikasi nama lain secara tak sengaja.
3. Untuk metrik lain, pilih warna token chart deterministik dari nama metrik (`metric`), bukan posisi atau identitas interface. Seri metrik yang sama harus satu warna pada semua interface dan urutan.
4. Pertahankan palet bertoken tema, tooltip/swatch/garis sinkron, pola dash yang ada. Jangan mengubah kontrak data atau tampilan non-warna.

## Validasi
- Tambahkan satu self-check kecil tanpa framework: `ifInOctets` dan `ifInErrors` hijau, `ifOutOctets` dan `ifOutErrors` merah; metrik biasa stabil lintas urutan/interface; warna grafik dan legend sama.
- Jalankan `npm run lint` dan `npm run typecheck` dari `frontend/`.
- Verifikasi chart dengan seri diurutkan ulang dan interface berbeda; arah Download tetap hijau, Upload tetap merah.

## Batasan
Hanya file grafik dan validasi terkait. Tidak mengubah palet global, schema API, tooltip/data shaping, atau warna metrik lain yang tidak terkait.