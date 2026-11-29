# Edit Device: interface ON/OFF aware + metrics lifecycle

## Goal

Dialog "Edit device" menampilkan interface yang sedang dimonitor saat dibuka (tanpa Discover dulu). Perubahan seleksi:
- **ON → OFF**: stop poll + hapus seluruh metrics interface itu (dengan konfirmasi user).
- **OFF → ON**: poll otomatis lanjut (sudah bekerja via allowlist) + reset baseline rate agar sample pertama bersih.

## Keputusan (dikonfirmasi user)

1. `config.interfaces` = **explicit allowlist; kosong = poll NONE** (ubah semantik legacy kosong=ALL).
2. Nama interface disimpan di **`config.interface_labels`** (`map[ifIndex]label`), diisi saat Discover & save. Dialog render dari config tersimpan, tanpa network call.
3. **Konfirmasi sebelum hapus** saat ada interface ON→OFF; tanpa konfirmasi bila tidak ada yang di-off-kan.
4. **Backfill legacy via migration SQL** dari metrics yang ada (bukan discovery runtime).

## Konteks kunci (hasil eksplorasi)

- Frontend: `frontend/components/devices/device-form-dialog.tsx` — `discoveredInterfaces` lokal, hanya terisi via Discover; Discover **menimpa** seleksi dengan semua interface (line 136-141). Save = `PUT /api/targets/{id}` full `DeviceInput`.
- Backend: selection hidup di `targets.config` JSONB saja. `services.TargetService.Update` (services/targets.go:42) tidak membandingkan config lama. `poller/snmp.go` `interfaceSelector` (line 57): `len==0 → nil → semua lolos`. Test `poller/snmp_filter_test.go` meng-assert semantik lama.
- Metrics: `metrics(target_id, metric, value, labels jsonb, ts)`, interface metrics berlabel `ifIndex` (+`name`). Satu-satunya penghapusan saat ini = FK cascade saat device dihapus. Postgres/Timescale hypertable opsional — `DELETE ... WHERE labels->>'ifIndex' = ANY($2)` aman di keduanya (`drop_chunks` tidak cocok, chunk time-based).
- Rate baseline: `poller.previous` map key `targetID:metric:ifIndex` (poller.go:165-174), tidak pernah di-prune → stale rate saat re-enable.
- Migrations: goose, prefix urut manual (`00001_init.sql` satu-satunya saat ini). **JANGAN timestamp manual** → migration baru `backend/migrations/00002_interface_allowlist_backfill.sql`.
- UI kit tersedia: dialog, checkbox, button, input, select, switch. Tidak ada alert-dialog → konfirmasi pakai state dua-tahap di dialog yang sama (tanpa komponen baru).

## Task list (urut)

### 1. Migration backfill — `backend/migrations/00002_interface_allowlist_backfill.sql`

Untuk `targets` `kind='snmp'` yang `config->'interfaces'` NULL/kosong:
- Isi `config.interfaces` = array `DISTINCT labels->>'ifIndex'` dari `metrics` milik target itu (hanya baris berlabel ifIndex).
- Isi `config.interface_labels` = objek `{ifIndex: name}` dari `labels->>'name'` terbaru per ifIndex (boleh kosong bila metrics lama tanpa name).
- Target tanpa metrics ifIndex sama sekali: set `interfaces: []` (none) — user memilih via Discover.
- Idempotent: hanya jalan bila key `interfaces` absent atau array kosong DAN belum ada key `interface_labels` (atau guard setara); tulis SQL `UPDATE ... WHERE` yang aman diulang.
- `-- +goose Up` saja cukup; Down no-op (data backfill, bukan skema).

### 2. Semantik allowlist baru — `backend/poller/snmp.go` + test

- `interfaceSelector([]) → map kosong (bukan nil)`; `keepInterface`: interface metric lolos hanya bila `ifaceSel[idx]`. Non-interface metrics tetap lolos.
- Field `Interfaces` di `snmpConfig`: hapus `omitempty` dari tag JSON **tidak perlu** — unmarshal array kosong tetap `[]string{}`; pastikan jalur config→snmpConfig mempertahankan presence (cek `snmp.go` unmarshal; `[]` vs absent dua-duanya = none).
- Update `snmp_filter_test.go`: kosong = drop semua interface metrics, non-interface tetap lolos.

### 3. Prune baseline rate saat reload — `backend/poller/poller.go`

Di `reload()`: setelah targets dibaca ulang, hapus entri `p.previous` yang prefix `targetID:`-nya milik target yang hilang/disabled, dan untuk target snmp aktif hapus entri ifIndex yang tidak ada di allowlist baru. (Mutex sudah ada.) Efek: OFF→ON sample pertama jadi 0 (baseline baru), bukan spike stale.

### 4. Primitive hapus metrics — `backend/models/metrics.go`

```go
func (s *DB) DeleteInterfaceMetrics(ctx context.Context, targetID string, ifIndexes []string) (int64, error)
// DELETE FROM metrics WHERE target_id = $1 AND labels->>'ifIndex' = ANY($2)
// return rows affected; no-op bila ifIndexes kosong
```

### 5. Diff + delete di update — `backend/services/targets.go` (+ controller)

- `Update`: selalu `GetTarget` lama (bukan hanya saat `Kind==""`).
- Parse `interfaces` lama & baru (keduanya explicit allowlist pasca-migration). Hitung `removed = old − new`.
- **Konfirmasi dua-tahap** (hindari hapus diam-diam oleh client lama): `targetRequest` (controllers/targets.go) tambah field opsional `confirm_removed_interfaces []string`.
  - Bila `removed` non-empty dan belum dikonfirmasi → HTTP 409 body `{code:"confirm_interface_removal", removed:[...ifIndex], labels:{...dari config lama...}}`. Tidak menulis apa pun.
  - Bila `confirm_removed_interfaces` mencakup semua `removed` → `UpdateTarget` → `DeleteInterfaceMetrics(removed)` → `triggerReload`.
- **Urutan & kegagalan**: update config dulu, delete kemudian. Bila delete gagal → log error + kembalikan sukses update dengan warning (poll sudah berhenti; metrics yatim tertinggal — acceptable, catat di log; retry = user save ulang tanpa perubahan tidak memicu diff, jadi sertakan pesan warning di response agar frontend bisa info). Jangan rollback config (poll stop adalah intent utama).
- `Create`: tidak ada diff. Validasi `validateSNMPConfig` tetap; `interface_labels` lolos sebagai bagian config opaque (cek normalization tidak membuang key tak dikenal — `services/validation.go`).

### 6. Frontend: dialog aware — `frontend/components/devices/device-form-dialog.tsx` (+ `lib/api.ts`)

- Type `TargetConfig` tambah `interface_labels?: Record<string,string>`.
- Saat open edit: bangun `discoveredInterfaces` dari `config.interface_labels` ∪ `config.interfaces` (fallback label `Interface N`). Tidak ada fetch baru.
- Discover sukses: **merge**, bukan overwrite — update labels & daftar, seleksi lama dipertahankan; interface baru hasil discover default **unchecked** (OFF→ON adalah aksi eksplisit user). Interface lama yang hilang dari hasil discover tetap tampil (marked stale boleh, nice-to-have) agar bisa di-off-kan.
- Simpan `interface_labels` ke `form.config` setiap Discover (dan pertahankan saat save).
- "Deselect all" kini berarti none — sesuai semantik baru, tanpa perubahan UI khusus.
- Save flow:
  1. `updateDevice` normal.
  2. Respons 409 `confirm_interface_removal` → tampilkan state konfirmasi in-dialog: daftar nama interface yang akan dihapus metricsnya permanen + tombol "Hapus & Simpan" / "Batal".
  3. Konfirmasi → kirim ulang PUT dengan `confirm_removed_interfaces` = daftar dari server.
- `lib/api.ts`: `updateDevice` terima opsi `confirmRemovedInterfaces?: string[]`; expose error body 409 terstruktur.

### 7. Verifikasi

- `go test ./...` di `backend/` (filter test baru: kosong=none; delete primitive bisa diuji via SQL manual bila tak ada harness DB — cukup unit test selector + prune logic yang testable).
- Migration diuji lokal: insert target snmp dengan interfaces kosong + metrics berlabel → jalankan migrate → cek config terisi; jalankan dua kali → idempotent.
- Manual smoke (frontend + backend jalan):
  1. Edit device existing → daftar interface tampil dengan nama, checkbox sesuai allowlist.
  2. Uncheck 1 interface → save → konfirmasi muncul → confirm → metrics ifIndex itu hilang dari `/api/metrics/latest` & grafik; poll berhenti.
  3. Re-check interface sama → save (tanpa konfirmasi) → poll lanjut, sample rate pertama 0/bukan spike.
  4. Deselect all → save + konfirmasi → tidak ada interface metrics baru.
  5. Discover → seleksi lama tidak berubah; interface baru unchecked.
- `npm run build` (atau `npx tsc --noEmit`) di `frontend/`.

## Risiko / catatan

- **Breaking semantics** kosong=none dimitigasi migration backfill; deploy backend+migration bersamaan (auto-run `MIGRATE_ON_START=true`).
- Client API lama yang PUT tanpa konfirmasi akan dapat 409 saat menghapus interface — by design (proteksi data).
- `DELETE` pada hypertable besar bisa lambat; terima untuk sekarang (skala kecil), tanpa `drop_chunks`.
- ifIndex bisa berubah setelah reboot perangkat — di luar scope; label tersimpan membantu user melihat mismatch via Discover.

## Out of scope

- Registry interface per-baris di DB / flag enabled per interface (cukup JSONB config).
- Retention policy metrics global.
- Perubahan grup (system/cpu/...) lifecycle — hanya interface yang punya delete-on-OFF.