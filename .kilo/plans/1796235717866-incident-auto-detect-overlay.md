# Insiden Otomatis (Deteksi) + Overlay RFO Manual

## Goal
Halaman Insiden menampilkan daftar gangguan **terdeteksi otomatis** dari sampel `icmp.up` (start/end dihitung, bukan diisi manual). Label RFO tetap diisi operator secara manual dan menempel ke gangguan berdasarkan overlap waktu.

## Kondisi saat ini (temuan)
- Outage sudah auto-terdeteksi: `backend/models/metrics.go` `Availability()`/`walkStatus()` menghasilkan segmen `down`/`unknown` dari `icmp.up`. `TargetAvailability.Segments` + `AvailabilitySummary` sudah tersedia via `GET /api/metrics/availability`.
- Tabel `incidents` (`migrations/00014_incidents.sql`) sengaja manual: `rfo NOT NULL`, tidak diturunkan dari polling. CRUD di `backend/services/incidents.go`, `backend/models/incidents.go`, `backend/controllers/incidents.go`.
- Frontend `app/incidents/page.tsx` hanya menampilkan baris `incidents` manual; `components/availability/incident-panel.tsx` sudah pre-fill waktu dari segmen down (satu-satunya tempat auto-fill ada).
- PDF `controllers/incident_pdf.go` butuh `Incident` nyata (id, started_at, ended_at, rfo).

## Keputusan (dikonfirmasi user)
1. **Auto-detect penuh** untuk data insiden; **RFO tetap input manual**.
2. **Hitung on-the-fly + overlay RFO**: insiden auto TIDAK disimpan. Waktu dihitung dari `icmp.up` (sama seperti availability), RFO manual di-overlay berdasarkan overlap. Tanpa migrasi, tanpa kolom sumber, tanpa reconciler.

## Model data gabungan (konsep)
Gabungkan di frontend (atau backend, lihat Tugas 2) per target:
- Sumber waktu: segmen `down` dari availability report (auto).
- Sumber RFO: `Incident` manual yang `started_at < segEnd && (ended_at==null || ended_at > segStart)`.
- Insiden efektif: `{ target_id, started_at=seg.start, ended_at=segEnd(atau null bila ongoing), rfo=overlay?.rfo ?? "", incidentId=overlay?.id ?? null, detected=true }`.
- Segmen `unknown` DIKELUARKAN (bukan gangguan) — konsisten plan RFO lama.
- Bila satu segmen down punya >1 RFO overlap: pilih yang paling baru diperbarui; sisanya tetap tampil sebagai catatan (opsional, out of scope untuk MVP — tampilkan RFO terbaru saja).

## Tugas implementasi (urut)

1. **Backend — endpoint gabungan (TIDAK wajib; default frontend-compose).**
   - Default: TIDAK menambah endpoint. Frontend sudah memanggil `fetchAvailability` + `fetchIncidents` dengan rentang sama; compose di klien.
   - (Opsional bila mau 1 round-trip) tambah `GET /api/incidents/detected` yang internal memanggil `Metrics.Availability` + `Incidents.List` lalu menggabung. Hanya jika user minta; MVP pakai compose klien.

2. **Frontend — lib compose.** `frontend/lib/api.ts` (atau helper baru `lib/incidents.ts`):
   - `detectIncidents(availability: AvailabilityReport, incidents: Incident[]): DetectedIncident[]`.
   - Filter `segment.status === "down"`, map ke `DetectedIncident`, cari overlay RFO by overlap, gabung.
   - Ekspor tipe `DetectedIncident` (field: `targetId, startedAt, endedAt|null, rfo, incidentId|null, ongoing`).

3. **Frontend — `app/incidents/page.tsx`.**
   - Ganti sumber daftar: `Promise.allSettled([fetchAvailability(range), fetchIncidents(range), fetchDevices()])`.
   - `setDetected(detectIncidents(avail, incRFO))`; render dari `DetectedIncident`.
   - Kartu: tampilkan badge "Terdeteksi" bila `incidentId==null` (belum ada RFO), "Pulih/Berlangsung" berdasar `ongoing`.
   - Tombol:
     - `incidentId==null` → "Catat RFO" → buka `IncidentForm` pre-fill `started_at/ended_at` dari deteksi (sudah didukung `PreFill`).
     - `incidentId!=null` → "Ubah"/"Tandai pulih"/"PDF" seperti sekarang.
   - Setelah simpan RFO, reload (agar overlay muncul).

4. **Frontend — `incident-form.tsx`.** Pastikan `PreFill` menerima `startedAt/endedAt` (sudah ada). Tidak perlu perubahan bila `IncidentPanel` sudah memakainya; verifikasi saja.

5. **PDF.** Tetap pakai `Incident` manual yang tersimpan (id nyata). Tombol PDF hanya muncul saat `incidentId!=null`. Gangguan terdeteksi tanpa RFO belum bisa PDF (butuh id) — sembunyikan tombol PDF untuk `incidentId==null`.

6. **UI copy.** `description` halaman: "Gangguan terdeteksi otomatis dari polling; catat RFO untuk menambahkan penyebab." `empty state` saat tak ada down: "Tidak ada gangguan terdeteksi pada rentang ini."

## Batas & risiko
- Segmen down bergantung rentang laporan & cadence (`availabilityInterval`, `availabilityGapFactor=2`); start/end bisa bergeser antar rentang. Jangan jadikan ID segmen sebagai kunci permanen — overlay via overlap, bukan id.
- `unknown` ≠ gangguan; jangan munculkan sebagai insiden.
- RFO tanpa deteksi (historical manual) tetap valid: bila tidak ada segmen down overlap, tetap tampilkan sebagai insiden manual (mode `detected=false`) agar data lama tidak hilang.
- Hindari dobel: satu segmen down + RFO overlap = satu baris.

## Validasi
- Unit: `detectIncidents` — down tanpa RFO, down+RFO overlap, ongoing (ended null), unknown diabaikan, RFO legacy tanpa down tetap tampil, multi-RFO ambil terbaru.
- `go test ./...` backend tetap hijau (tidak ada perubahan backend di MVP).
- Frontend lint/typecheck; manual: rentang dengan down terdeteksi muncul tanpa input; catat RFO → overlay tampil; tandai pulih → ended_at terisi.
- PDF hanya untuk yang punya RFO tersimpan.

## Catatan
- MVP tanpa migrasi, tanpa perubahan backend. Bila nanti butuh stabilitas lintas rentang, jalur upgrade = persist baris insiden otomatis (reconciler) — di luar scope sekarang.
- Implementasi perlu agent capable (edit source). Plan-only agent tidak mengubah kode.