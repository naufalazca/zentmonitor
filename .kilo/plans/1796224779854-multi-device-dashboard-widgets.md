# Rencana: Widget Dashboard Multi-Device

## Tujuan dan keputusan
- `graph` dan `card` dapat memuat beberapa device dalam satu widget.
- Setiap device memiliki daftar metrik sendiri; interface selection juga per device.
- `graph`: satu panel grafik per device. `card`: satu kartu per seri, label menyertakan nama device dan metrik.
- Rentang waktu dan interval tetap berlaku untuk seluruh widget.
- Pertahankan visual, komponen chart/card, serta API metrik yang ada; tidak perlu migration DB atau dependency baru.

## Implementasi
1. Ubah konfigurasi widget frontend dari satu `deviceId/metrics/interfaces` menjadi daftar konfigurasi device `{ deviceId, metrics, interfaces }`; `rangeMs` dan `bucketSeconds` tetap di tingkat widget.
2. Tambah normalisasi konfigurasi lama: konversi `deviceId/metrics/interfaces` menjadi satu item daftar, lalu simpan format baru ketika konfigurasi widget berikutnya disimpan. Tetap tampilkan layout lama yang belum diedit.
3. Ubah editor `DashboardGraph`: pilih beberapa device; render pemilih metrik dan interface terpisah untuk masing-masing device. Metrik tersedia diambil per device; pengguna dapat menghapus device dari widget. Pertahankan tombol `Tampilkan/Ubah`, state draft, focus-visible, label kontrol aksesibel.
4. Ambil data melalui `fetchAvailableMetrics(deviceId)` dan `fetchMetrics({ targetId: deviceId, ... })` per device. Abaikan respons stale setelah device/config berubah; tampilkan error per device tanpa menyembunyikan panel lain.
5. Render grafik dengan builder yang ada per device agar metrik dari device berbeda tidak tercampur. Untuk kartu, gabungkan output kartu setiap device dan sertakan nama device pada label/key untuk mencegah benturan.
6. Perbarui tipe `GraphWidgetConfig` frontend dan `models.GraphWidgetConfig` Go. Pertahankan decode legacy `deviceId` agar layout tersimpan lama tetap terbaca; validasi backend memastikan ID device/metrik/interface non-kosong dan tidak duplikat dalam konfigurasi baru. Tidak perlu endpoint atau perubahan skema DB.

## Validasi
- Tambah/update test Go untuk decode konfigurasi lama, konfigurasi banyak device, serta ID/metrik/interface kosong atau duplikat.
- Jalankan `go test ./...` dari `backend/`, `npm run typecheck`, dan `npm run lint` dari `frontend/`.
- Manual: konfigurasi Device 1 (Ping/Jitter) dan Device 2 (Ping saja); verifikasi editor independen, panel grafik terpisah, kartu berlabel device, rentang waktu tersimpan, refresh mempertahankan konfigurasi, serta layout lama satu-device tetap berfungsi.
- Baca panduan Next.js relevan di `frontend/node_modules/next/dist/docs/` sebelum mengubah kode frontend, sesuai `frontend/AGENTS.md`.