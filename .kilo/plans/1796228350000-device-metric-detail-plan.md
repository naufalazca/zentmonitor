# Rencana: Pemeriksaan metrik detail per device

## Tujuan dan keputusan
- Jadikan halaman **Grafik** tempat pemeriksaan mendalam untuk satu device terpilih: jelas menunjukkan apa yang dimonitor dan data aktualnya.
- Dashboard tetap ringkas sesuai kebutuhan sekarang; tidak mengubah susunan/widget dashboard.
- Gunakan hanya metrik yang sudah dikumpulkan dan dikembalikan API. Tidak menambah polling, sensor SNMP/ICMP/script, endpoint, atau migrasi DB.
- Pilihan device dan rentang waktu tetap berlaku. Semua grup metrik yang tersedia tampil otomatis; kontrol grup/interface/ONU menjadi filter opsional, bukan prasyarat agar grafik muncul.

## Arsitektur saat ini
- `frontend/components/graph/graph.tsx`: pemilih satu device, mengambil `/api/metrics/available` dan `/api/metrics`, menyediakan filter grup/interface/ONU dan rentang; grup tidak terpilih pada awalnya sehingga grafik belum tampil sampai pengguna mencentang grup.
- `frontend/components/graph/chart.tsx` beserta builder system/CPU/memory/interface/health/OLT/other: merender grafik Recharts, statistik min/avg/max, kartu ICMP/status, serta pengelompokan interface.
- `frontend/lib/api.ts`: tipe dan pemanggil API. Backend `GET /api/metrics/available?target_id=...` mengembalikan metrik yang punya sampel terbaru; `GET /api/metrics` mengembalikan titik histori dan statistik.
- Kelompok yang benar-benar tersedia per device dapat berbeda: System/ICMP, CPU, Memory, Interfaces, Health, OLT, Other. Metrik dan sensor tampil hanya jika ada pada respons available/data; tidak mengarang dukungan yang belum dipoll.

## Langkah implementasi
1. Ubah inisialisasi/penanganan pilihan grup di `graph.tsx`: setelah metadata device dimuat/berubah, pilih semua grup yang tersedia secara default; pertahankan pilihan pengguna ketika data direfresh, dan buang hanya grup yang sudah tidak tersedia. Tetap izinkan pengguna menyembunyikan grup.
2. Tambahkan bagian inventaris pemeriksaan per device pada halaman Grafik: kelompokkan nama tampilan metrik dari `available` per kategori, tandai kategori/perangkat tanpa data dengan jelas, serta gunakan label interface/ONU bila tersedia. Inventaris menjawab “apa yang dimonitor” tanpa menganggap nilai historis sebagai status terkini.
3. Untuk metrik yang memiliki nilai terbaru, tampilkan nilai/timestamp terbaru atau indikator status yang memang valid; gunakan pola kartu/status yang sudah ada untuk ICMP, interface, health, memory, dan OLT. Jangan menyimpulkan sehat/buruk dari ambang generik yang belum disepakati. Nilai bertimestamp lama harus ditandai stale atau tidak dinyatakan sebagai status live.
4. Pertahankan grafik histori, kontrol rentang/bucket, filter interface/ONU, error dan stale-data behavior yang ada. Hindari menggabungkan series lintas device; halaman tetap fokus pada device terpilih.
5. Dashboard, format penyimpanan widget, backend collector/API, dan skema DB tetap tidak berubah.

## Batasan dan risiko
- `/api/metrics/available` dibangun dari metrik terbaru yang tersimpan; device belum pernah dipoll atau metrik stale dapat tampak seolah tidak tersedia. Inventaris perlu membedakan “belum ada data” dari “tidak dimonitor” bila API belum dapat memastikan konfigurasi polling. Jangan menyatakan konfigurasi poller sebagai fakta berdasarkan sampel saja.
- Semua grup tampil otomatis dapat menambah tinggi halaman dan banyak chart, khususnya interface/ONU. Pertahankan filter per grup, pencarian ONU, dan tata letak responsif; jangan menambah fan-out request.
- Data histori tetap dibatasi endpoint dan kueri per device. Jangan meminta semua device sekaligus atau menghapus filter `target_id`.
- Ambang status perangkat/sensor selain yang telah ada diimplementasi saat ini bukan bagian scope; keputusan ambang perlu spesifikasi terpisah.
- Jika dibutuhkan daftar sensor yang dikonfigurasi tetapi belum menghasilkan sampel, perlu perluasan API/konfigurasi poller di fase terpisah.

## Validasi
- Uji build/lint dan tes frontend yang tersedia setelah perubahan.
- Verifikasi manual device dengan kategori beragam: semua grup tersedia terpilih otomatis; grup tanpa metrik tidak muncul; semua chart/detail dan filter tetap bekerja.
- Verifikasi pergantian device, refresh metadata, rentang waktu, dan device tanpa histori; pilihan grup tidak bocor ke device lain dan error tidak menghapus data lama tanpa penanda.
- Verifikasi interface labels dan filter ONU, unit/nilai terbaru/timestamp, serta tampilan mobile/keyboard/focus.
- Pastikan Dashboard dan konfigurasi widget tidak berubah; tidak ada migrasi DB atau perubahan polling.
