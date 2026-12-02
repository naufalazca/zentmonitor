# Availability RFO

## Goal
Catat penyebab gangguan (RFO) per device, saat Down masih berlangsung atau setelah pulih, dan tampilkan pada halaman Ketersediaan. RFO berupa teks bebas terlebih dahulu, dengan skema yang dapat dikembangkan menjadi kategori + catatan.

## Kondisi saat ini
`GET /api/metrics/availability` menghitung segmen `down`/`unknown` dari sampel `icmp.up`; segmen bergantung pada rentang laporan dan tidak cocok menjadi penyimpanan permanen. Halaman `frontend/app/availability/page.tsx` menampilkan segmen, tetapi belum menyediakan pengelolaan insiden. Endpoint API berada di `backend/controllers/router.go`; migrasi SQL di-embed melalui `backend/migrations/embed.go`.

## Keputusan
- Catatan melekat pada target dan rentang insiden yang eksplisit, bukan ID segmen kalkulasi.
- `started_at` wajib; `ended_at` nullable selama gangguan masih berlangsung dan dapat diperbarui saat pulih. Insiden historis menerima kedua waktu.
- RFO berupa teks bebas; simpan pada field yang terpisah agar kategori dapat ditambahkan kemudian.
- Superadmin/manager dapat membuat dan mengubah; seluruh peran yang berhak membaca availability dapat melihat RFO.
- RFO khusus gangguan terkonfirmasi (Down); `unknown` berarti celah data dan tidak dianggap gangguan.

## Rencana implementasi
1. Tambahkan migrasi SQL untuk tabel insiden, FK target, waktu mulai/akhir, teks RFO, metadata pembuat/pembaruan bila pola DB mendukung; beri constraint `ended_at IS NULL OR ended_at >= started_at` dan indeks target/waktu. Gunakan penomoran migrasi berikutnya, tanpa timestamp manual.
2. Tambahkan model dan operasi DB/service untuk daftar insiden dalam rentang, membuat insiden, serta mengubah RFO/waktu pulih. Validasi target, teks nonkosong/trimmed, timestamp, serta urutan waktu. Pertahankan scope corporate pada baca dan tulis; jangan mempercayai `target_id` dari client tanpa otorisasi target.
3. Tambahkan endpoint terautentikasi untuk mengambil insiden pada availability range, serta endpoint tulis yang dibatasi `superadmin`/`manager`. Kembalikan kesalahan validasi dan akses dengan status yang konsisten terhadap pola API saat ini.
4. Perluas tipe dan helper API frontend. Di kartu device, tampilkan insiden yang tumpang tindih dengan rentang terpilih, form teks RFO dan waktu mulai, serta waktu pulih opsional; izinkan edit/penutupan insiden ongoing. Sediakan input tanggal/waktu yang dapat dipakai mengisi kejadian lampau.
5. Sembunyikan kontrol tulis untuk peran selain superadmin/manager, tetapi tetap tampilkan RFO baca-saja. Pertahankan tampilan status `unknown` terpisah dari insiden.

## Batas dan risiko
- Segmen Down hasil polling bisa berbeda dari waktu insiden yang diketahui operator; jangan otomatis mengubah waktu RFO mengikuti hasil kalkulasi.
- Definisikan overlap rentang laporan sebagai `started_at < to AND (ended_at IS NULL OR ended_at > from)`.
- Cegah akses lintas corporate pada operasi baca/tulis; foreign key saja tidak cukup untuk otorisasi.
- Hindari kehilangan alasan saat insiden ongoing diperbarui atau disimpan dengan rentang laporan berbeda.

## Validasi
- Unit test validasi waktu/RFO dan pemeriksaan query overlap termasuk insiden ongoing serta batas eksklusif.
- Test endpoint: role yang diizinkan/ditolak, corporate scope, target tidak ada, payload invalid, update waktu pulih.
- Jalankan seluruh test backend terkait, lint/typecheck frontend, dan tes UI untuk Down, Unknown, insiden aktif, serta RFO historis dalam beberapa rentang tanggal.
