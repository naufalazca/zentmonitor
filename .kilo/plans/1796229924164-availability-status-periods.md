# Availability status periods

## Goal
Pada tiap kartu device di halaman Ketersediaan, tampilkan kapan status `down` atau `unknown` terjadi, dikelompokkan per tanggal lokal, selain ringkasan up/down/unknown saat ini. Ini periode status hasil inferensi sampel polling, bukan timeout probe 10 detik.

## Fakta dan keputusan
- `frontend/app/availability/page.tsx` merender `UsageBar` sebagai proporsi durasi; response sekarang hanya membawa total detik per status.
- `backend/models/metrics.go` memiliki sampel `icmp.up` dan `segmentStatus`, dengan aturan 2× interval, backfill awal up, perpanjangan up terakhir hingga akhir rentang, down terakhir dibatasi 2× interval. Unknown adalah sisa waktu yang tidak terklasifikasi.
- Pilihan UI: daftar periode; rentang multi-hari dikelompokkan per tanggal lokal. Label waktu mengikuti zona waktu browser seperti date range Availability. Periode yang masih berlangsung pada akhir rentang diberi label akhir rentang.
- Pertahankan bar dan angka ringkasan; bedakan down dari unknown, jangan tampilkan up sebagai daftar kejadian. Script device tetap tidak monitorable.

## Implementasi
1. **Backend `backend/models/metrics.go`**: tambahkan tipe segmen JSON dengan status (`down`/`unknown`), awal, dan akhir timestamp; sertakan segmen per `TargetAvailability`. Bentuk segmen dan durasi melalui satu traversal atas sampel ternormalisasi agar pembulatan detik serta aturan batas identik dengan ringkasan. Clip seluruh segmen ke `[from,to)`; gabungkan status adjacent sama bila relevan. Hindari menghasilkan satu segmen `up` per sampel.
2. **Backend tests `backend/models/metrics_test.go`**: perluas pengujian segmentasi untuk transisi down→up, gap yang berubah menjadi unknown setelah 2× interval, backfill awal, sampel akhir down, clamp ujung rentang, sampel kosong; pastikan total durasi segmen cocok dengan summary dan cakupan corporate/query tidak berubah.
3. **API type `frontend/lib/api.ts`**: tambahkan tipe segmen pada `TargetAvailability`; pertahankan field summary yang sudah ada. Endpoint tetap sama, tanpa migrasi DB.
4. **UI `frontend/app/availability/page.tsx`**: render daftar yang ringkas di bawah bar/perincian; kelompokkan segmen menurut hari lokal; tampilkan status, jam mulai–selesai, dan tanggal. Untuk segmen yang batas akhirnya sama dengan `report.to`, label akhir rentang (dan bukan klaim kejadian pulih). Gunakan `<time>`/semantik daftar, gaya responsif dan kontras status; keadaan tanpa periode down/unknown tampilkan “Tidak ada periode gangguan/data tidak tersedia” secara jelas.
5. Validasi zona waktu: format semua segmen dengan zona lokal browser; tanggal query dan rentang tetap `[from,to)` serta clamp backend yang ada. Jangan menghitung ulang status di frontend.

## Batasan dan risiko
- Data hanya membuktikan status dari polling dan aturan inferensi saat ini; outage singkat antar-poll dapat luput. Perubahan interval polling historis tidak tersimpan, sehingga klasifikasi lama memakai interval target saat ini.
- Akhir rentang hari ini umumnya waktu saat ini karena backend clamp `to`; akhir periode di sana berarti status belum diketahui pulih, bukan pasti berlanjut secara aktual.
- Perubahan endpoint menambah payload proporsional jumlah transisi periode, bukan jumlah semua sampel; pastikan tidak serialisasi sampel mentah.

## Validasi
- `cd backend && go test ./...`
- `cd frontend && npx tsc --noEmit` (atau pemeriksaan typecheck yang ditetapkan package scripts).
- Uji manual availability satu hari dan beberapa hari: waktu tepat di zona lokal, status down/unknown terpisah, hari parsial dan rentang DST, tidak ada periode, serta periode yang berakhir di batas `to`.
