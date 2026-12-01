# Availability by time range

## Goal
Ubah availability harian menjadi ringkasan downtime berbasis rentang tanggal. Backend mengembalikan data final per perangkat dan agregat; frontend hanya memilih rentang serta merender response.

## Keputusan
- Tanggal awal/akhir dipilih dalam zona waktu browser. UI mengirim timestamp ISO-8601 ber-offset; backend normalisasi ke UTC. Interval query `[from,to)`.
- Maksimum rentang 30 hari, tetap seperti batas endpoint sekarang; invalid/terlalu panjang => HTTP 400.
- Sampel `icmp.up=0/1` berlaku sampai sampel berikutnya, tetapi paling lama `2 × Target.IntervalSeconds` yang berlaku saat ini. Setelah batas itu, sisa gap sampai sampel berikutnya adalah unknown.
- Status setelah sampel terakhir dalam rentang langsung unknown; jangan ekstrapolasi.
- Potong interval pada batas rentang. Sebelum sampel pertama, durasi unknown.
- Tidak ada sampel: perangkat tetap ada di hasil, `up/down=0`, `unknown=seluruh rentang`, persentase downtime null.
- Kirim durasi downtime dan persentase downtime per perangkat serta agregat. Persentase = `down / (up + down)`; unknown dikeluarkan. Sertakan durasi unknown dan coverage (`(up+down)/rentang`). Agregat menjumlahkan durasi lintas perangkat (device-time), bukan merata-ratakan persentase perangkat.
- Response API menyertakan metadata perangkat (ID, nama, host, jenis) sehingga UI tidak perlu fetch perangkat terpisah.
- Gunakan `Target.IntervalSeconds` aktual yang dipakai poller sebagai ambang. Ini heuristik: interval historis tidak tersimpan. Perubahan scheduler/interval ICMP global di luar cakupan.

## Arsitektur saat ini
- `GET /api/metrics/availability` menerima `date`; controller memetakan hari UTC.
- `backend/models/metrics.go` menghitung rata-rata sampel per hari; `backend/services/metrics.go` meneruskan ke model.
- Poller menyimpan `icmp.up` 0/1 pada timestamp poll. Error poll tidak membuat sampel. `Target.IntervalSeconds` dipakai poller.
- Frontend `frontend/app/availability/page.tsx` memanggil `fetchAvailability(date)` dan `fetchDevices()`, lalu menggabungkan serta menghitung agregat di browser.

## Rencana implementasi
1. Model/SQL: ganti agregasi harian dengan query sampel dalam rentang plus satu sampel sebelum `from` untuk menentukan status awal. Ambil daftar perangkat dalam scope RBAC yang sama, termasuk perangkat tanpa sampel; sediakan interval target untuk klasifikasi gap. Implementasikan segmentasi durasi, clipping, batas 2× interval, unknown awal/gap, dan unknown setelah sampel terakhir. Periksa indeks timestamp/target dan batas query.
2. Service/controller: terima `from`/`to` timestamp ISO-8601, validasi parse, urutan, rentang positif dan maksimum 30 hari; normalisasi UTC, pertahankan corporate scope. Hapus parameter `date` lama jika tidak ada konsumen lain; update route/kontrak endpoint.
3. Response: kembalikan metadata, `up_duration`, `down_duration`, `unknown_duration`, `observed_duration`, `coverage_pct`, `downtime_pct` (null jika tidak ada waktu teramati) per perangkat; sertakan nilai gabungan dengan definisi device-time yang sama. Gunakan tipe durasi konsisten (mis. detik integer) dan definisikan rounding hanya untuk persentase.
4. Frontend API/types: ubah `DailyAvailability`/`fetchAvailability` ke kontrak range baru.
5. Frontend availability: gunakan input tanggal lokal dan konversikan awal tanggal serta awal hari setelah tanggal akhir ke ISO timestamp; tampilkan timezone browser, durasi down dan persentase, unknown/coverage, serta total. Render langsung response tanpa `fetchDevices` atau kalkulasi angka di UI; pertahankan loading/error/empty states.

## File utama
- `backend/controllers/metrics.go`, `backend/controllers/router.go`, `backend/controllers/rbac.go`
- `backend/services/metrics.go`
- `backend/models/metrics.go`
- `backend/models/metrics_test.go`, `backend/controllers/metrics_availability_test.go`
- `frontend/lib/api.ts`
- `frontend/app/availability/page.tsx`

## Risiko dan batasan
- `Target.IntervalSeconds` saat ini dapat berbeda per target dan interval historis tidak tercatat; perubahan cadence dapat salah mengklasifikasi gap. API harus mengembalikan `unknown` sesuai aturan, bukan menganggap gap panjang sebagai down/up.
- Collector failure tidak tersimpan; metrik tidak dapat membedakan outage dari kegagalan polling.
- Endpoint harus menjaga scope RBAC saat menggabungkan daftar target dan sampel agar metadata lintas corporate tidak bocor.
- Perangkat tanpa sampel (termasuk jenis target yang tidak menghasilkan `icmp.up`) tetap tampil dengan coverage 0 dan downtime null.
- Rentang tanggal browser pada DST menghasilkan panjang hari lokal yang dapat berbeda dari 24 jam; gunakan timestamp batas lokal sebenarnya, jangan menambah 24 jam tetap.

## Validasi
- Unit test segmentasi: transisi up/down, clipping dua batas, sampel sebelum awal, gap ≤2×, gap >2× dengan unknown, tidak ada sampel, sampel terakhir tidak diekstrapolasi, persentase null saat observed=0, agregat device-time.
- Controller tests: timestamp ber-offset/UTC, malformed, `from >= to`, rentang >30 hari, batas eksklusif, scope corporate dan response metadata.
- Frontend check: konversi tanggal lokal menjadi batas timestamp (termasuk DST), rendering response tanpa agregasi lokal, states error/loading/no data.
- Jalankan test backend dan validasi build/lint frontend sesuai scripts repository.
