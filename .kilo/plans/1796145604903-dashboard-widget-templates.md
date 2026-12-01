# Dashboard Graph/Card widget templates

## Goal
Tambahkan alur LibreNMS-style: **Tambah widget → pilih Graph atau Card → pilih device dan bundle metrik**. Graph tetap menampilkan chart; Card menampilkan satu kartu per metrik dalam bundle terpilih.

## Keputusan
- Graph dan Card adalah tipe widget berulang, dipilih saat widget ditambahkan.
- Satu widget memilih satu device dan satu bundle. Bundle adalah grup metrik yang tersedia untuk device (mis. System, CPU, Memory); bukan satu metrik tunggal.
- Card menghasilkan kartu untuk tiap metrik/seri dalam bundle; jangan menggabungkan metrik berbeda menjadi satu angka agregat.
- Hak edit layout tetap superadmin-only, termasuk pilihan dashboard pengguna lain.
- Widget Graph tersimpan tetap berfungsi tanpa migrasi DB; konfigurasi tersimpan sebagai JSON.

## Kondisi saat ini
`WidgetBoard` menangani tambah, hapus, urutkan, dan simpan layout. Dashboard memiliki tipe `graph` berulang; `DashboardGraph` mengurus pemilihan device, bundle/interface, range, pengambilan data, dan chart. Frontend dan backend memakai `GraphWidgetConfig`; backend mendaftarkan serta memvalidasi tipe widget. Layout lama dapat berisi Graph tanpa config dan dinormalisasi ke default.

## Implementasi
1. Tambah tipe `card` pada registry dashboard frontend/backend dan daftar tipe berulang. Label tambah widget menjadi pilihan Graph dan Card; buat ID stabil unik per instance.
2. Reuse konfigurasi metrik/device/range yang sudah ada untuk kedua tipe. Pertahankan konfigurasi Graph lama; Card membatasi pemilihan ke satu bundle. Untuk bundle interfaces, pertahankan pemilihan interface yang sudah berlaku.
3. Ekstrak atau perluas alur konfigurasi/pengambilan metrik `DashboardGraph` agar kedua template berbagi pemilihan target, bundle, range, loading, dan error tanpa menduplikasi request.
4. Untuk `graph`, render chart saat ini tanpa perubahan perilaku. Untuk `card`, render satu kartu per metrik/seri memakai data historis yang sama dan komponen kartu/sparkline yang tersedia; tampilkan label, nilai terkini, unit/format sesuai metrik.
5. Validasi backend bahwa `card` memakai konfigurasi valid, satu bundle maksimum, ID mengikuti prefix uniknya, serta tidak menerima config invalid. Jangan menambah migrasi DB kecuali implementasi membuktikan JSON layout tidak cukup.
6. Perbarui tests layout service untuk menerima Card valid dan menolak config Card invalid; tambah verifikasi ringan untuk konfigurasi lama Graph dan pemetaan tampilan Card.

## Batas dan risiko
- Metrik dalam bundle dapat punya banyak seri karena label (mis. core/interface); tampilkan seri terpisah agar data tidak hilang atau diagregasi keliru.
- Bundle kosong/tidak didukung harus memberi empty state, bukan kartu nol.
- Layout lama tanpa `template` tidak perlu diubah: tipe widget `graph` tetap menentukan tampilan.
- Pastikan pemilihan target mengikuti daftar device terotorisasi yang sudah diberikan dashboard; jangan memperluas akses API.

## Validasi
- Jalankan tes backend service layout dan tes frontend yang relevan.
- Typecheck/lint frontend dan tes backend penuh sesuai skrip proyek.
- Uji manual: tambah Graph dan Card sekaligus, pilih device/bundle berbeda, simpan/muat ulang, edit/hapus/urutkan; verifikasi Graph lama tetap sama dan Card menampilkan setiap seri dengan benar.
