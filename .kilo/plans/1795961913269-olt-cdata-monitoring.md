# Monitoring scrap OLT C-DATA — plan implementasi

## Tujuan
Menambahkan polling metrik OLT C-DATA ke pipeline `metrics` yang sudah ada, dengan kredensial (host/port/username/password) disimpan di DB, dikelola via API + UI, dan di-inject ke subprocess Python sebagai env. Tidak membuat collector Go baru.

## Keputusan (dari diskusi)
- Scrape = **metrik time-series berkala**, bukan laporan mentah/ekspor.
- Alur kredensial: **DB → poller → env subprocess**. Python tidak konek DB.
- Target script memilih kredensial via `config.credential_id` (UUID). `config.env` biasa tetap didukung untuk script generik.
- UI kredensial **dibuat sekalian**.
- Password di DB **plaintext dulu** (konsisten dengan `community` SNMP), tapi **tidak pernah dikirim ke API/UI** (`json:"-"` + service view).
- Host/port ikut di tabel kredensial (1 record = 1 OLT).
- Metrik: **set inti** saja (lihat daftar di bawah). Tidak flatten semua field.

## Arsitektur / alur data
`UI /api/olt-credentials` → `OLTCredentialService` → `models.DB` (tabel `olt_credentials`) → saat poll, `scriptCollector` baca credential by `config.credential_id` → inject `OLT_HOST/OLT_PORT/OLT_USER/OLT_PASS` ke env → `cdata.py` → stdout `{"metrics":[...]}` → `scriptCollector` → `models.Metric` → `metrics` table → grafik/availability.

Tidak ada cache credential: per poll selalu baca DB. Perubahan kredensial langsung dipakai poll berikutnya (tanpa `poller.Reload()`).

## Tasks (urutan implementasi)

### 1. Migration + model
- Buat `backend/migrations/00003_olt_credentials.sql` (goose `Up`/`Down`, lanjut dari `00002`):
  - `olt_credentials(id uuid PK DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, host text NOT NULL, port int NOT NULL DEFAULT 1005 CHECK (port BETWEEN 1 AND 65535), username text NOT NULL, password text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`.
  - `Down`: `DROP TABLE IF EXISTS olt_credentials;`
  - Jangan pakai timestamp buatan manual; pakai default DB `now()`.
- `backend/models/model.go`: tambah `OLTCredential` dengan `Password string \`json:"-"\`` (field lain: `ID, Name, Host, Port, Username, CreatedAt, UpdatedAt`).
- `backend/models/olt_credentials.go`: `ListOLTCredentials`, `GetOLTCredential`, `CreateOLTCredential`, `UpdateOLTCredential`, `DeleteOLTCredential`; ikuti pola `backend/models/targets.go` (`ErrNotFound` dari `pgx.ErrNoRows`). `GetOLTCredential` dipakai poller. `Update`: service yang mengisi password lama saat input password kosong.

### 2. Service + API kredensial
- `backend/services/olt_credentials.go`: `OLTCredentialService` CRUD. Validasi: `name`, `host`, `username`, `password` wajib; `port` 1..65535; `ValidationError` → HTTP 400. Return model dengan password tersembunyi (via `json:"-"`; pastikan tidak ada DTO yang meng-ekspos field password).
- `backend/controllers/olt_credentials.go`: handler list/get/create/update/delete; pakai `decodeJSON`, `writeJSON`, `writeServiceError` seperti `controllers/targets.go`.
- `backend/controllers/router.go`: daftar route `/api/olt-credentials` (GET `/`, POST `/`, GET/PUT/DELETE `/{id}`) di dalam grup auth. Tambah field `Credentials *services.OLTCredentialService` di `Server`.
- `backend/main.go`: wire `Credentials: services.NewOLTCredentialService(st)`.

### 3. Poller: inject credential ke script
- `backend/poller/poller.go`: tambah `GetOLTCredential(ctx context.Context, id string) (models.OLTCredential, error)` ke interface `Store` (di samping `ListTargets`, `InsertMetrics`).
- `backend/poller/collector.go`: `collectors()` terima `Store`; registry `KindScript` memakai `scriptCollector{store: store}`.
- `backend/poller/script.go`:
  - `scriptConfig` tambah `CredentialID string \`json:"credential_id"\``.
  - Di `Collect`: jika `CredentialID != ""`, panggil `store.GetOLTCredential(ctx, id)`; inject `OLT_HOST`, `OLT_PORT` (decimal), `OLT_USER`, `OLT_PASS`. Env ini ditambah **setelah** `cfg.Env` supaya nilai credential menang atas env statis.
  - Credential tidak ditemukan → error jelas (`credential <id> tidak ditemukan`), poll gagal, tidak crash.
  - Tanpa `credential_id`, perilaku script generik tetap sama.

### 4. `backend/scripts/olt_cdata/cdata.py`
- Hapus default user/pw hardcode `hermes`. `Olt.__init__` baca env: `OLT_HOST` (default host lama), `OLT_PORT` (default 1005), `OLT_USER` + `OLT_PASS` wajib, `OLT_TIMEOUT` default 10 detik. Error bila user/pass kosong.
- Pertahankan `PAGE = 50`, login MD5 + token header, retry `code==2`, pagination, TLS unverified.
- Tambah fungsi murni `build_metrics(snapshot) -> list[dict]`; `__main__` hanya prints `{"metrics": [...]}` ke stdout; error ke stderr + exit 1. Tidak ada teks/assert di stdout.
- Conversi angka defensif: `None`, string tak ter-parse, `NaN`, `Inf` → metrik dilewati (Go `json.Unmarshal` menolak `NaN`).
- Nama metrik & label (set inti):
  - Tanpa label: `olt_cdata_total_onu` ← `brief.Total`, `olt_cdata_registered_onu` ← `brief.Register`, `olt_cdata_online_onu` ← `brief.Online`, `olt_cdata_active_onu` ← `brief.Active`, `olt_cdata_onu_alarm` ← `brief.OnuAlarm`, `olt_cdata_alarms_active` ← `snapshot.alarms`, `olt_cdata_cpu_pct` ← `device.CpuUsage`, `olt_cdata_ram_pct` ← `device.RamUsage`, `olt_cdata_temp_c` ← `device.Temp`, `olt_cdata_uptime_s` ← `device.Uptime`.
  - Label `pon_id`: `olt_cdata_pon_online` ← `pons[].Online`, `olt_cdata_pon_total` ← `pons[].Total`.
  - Label `pon_id`, `onu_id`, `onu_name`: `olt_cdata_onu_rx_power_dbm` ← `onus[].RxPower` (hanya yang tidak null).

### 5. Target & konfigurasi awal
- Buat kredensial lewat UI/API, lalu target via `POST /api/targets`:
  ```json
  {"name":"OLT-CDATA","kind":"script","config":{"path":"/scripts/olt_cdata/cdata.py","credential_id":"<uuid-kredensial>"},"interval_seconds":360,"timeout_seconds":300}
  ```
- Path di Docker: `/scripts/olt_cdata/cdata.py` (`Dockerfile` menyalin `backend/scripts` ke `/scripts`); di dev lokal: `backend/scripts/olt_cdata/cdata.py`.
- `timeout_seconds` harus jauh di atas 10 detik (default poller): `_page` bisa banyak halaman × `OLT_TIMEOUT`. Mulai 300 detik / interval 360 detik; naikkan bila jumlah ONU besar.

### 6. Frontend
- Sebelum edit frontend, wajib baca guide di `frontend/node_modules/next/dist/docs/` sesuai `frontend/AGENTS.md`.
- `frontend/lib/api.ts`: tipe `OLTCredential`, `OLTCredentialInput`, fungsi list/create/update/delete `/api/olt-credentials`; `TargetConfig` tambah `credential_id?: string`.
- `frontend/app/credentials/page.tsx` + `frontend/components/credentials/credential-form-dialog.tsx`: list name/host/port/username; form create/edit; password input `type="password"`, placeholder “unchanged” saat edit; **jangan render password**.
- `frontend/components/base/sidebar.tsx`: ganti placeholder Settings “Soon” dengan link `/credentials`.
- `frontend/components/devices/device-form-dialog.tsx`: saat `kind === "script"`, tambah select “OLT credential (C-DATA)” dari `listCredentials()` dan simpan `config.credential_id`. Bersifat opsional agar script generik tidak rusak.

### 7. Dokumentasi & tes
- `README.md`: dokumentasi endpoint kredensial, env vars script, `credential_id`, daftar metrik, contoh target, catatan password plaintext & timeout.
- Tes stdlib (tanpa framework baru):
  - `backend/scripts/olt_cdata/cdata_test.py`: fixture `snapshot()` → `unittest`.assert untuk nama metrik, label, jumlah, dan skip nilai invalid.
  - `backend/poller/script_test.go`: fake `Store` menguji inject env dari `credential_id` (credential menimpa `config.Env`) dan fallback script tanpa credential.
  - `backend/services/olt_credentials_test.go` (atau test JSON model): password tidak muncul saat marshal; validasi input.
- Validasi: `go test ./...`; `python -m unittest backend/scripts/olt_cdata/cdata_test.py` dari root repo; build frontend sesuai script di `frontend/package.json` (mis. `npm run build`).

## Failure modes & penanganan
- Token expired → retry login sekali (sudah ada).
- Body >40960 byte terpotong → `PAGE = 50` dipertahankan, jangan `PageSize=0/200`.
- ONU naik di antara request → `RxPower` null; metrik dilewati, bukan error.
- Kredensial dihapus saat target masih pakai → poll error sampai `credential_id` diganti. Pencegahan delete via referensi target **out of scope**.
- Password plaintext di DB → risiko diterima; akses DB/API Basic-auth dipercaya. Enkripsi bisa menyusul jika diperlukan.
- Poll timeout → sesuaikan `timeout_seconds`/`OLT_TIMEOUT`; metrik lama tetap tersimpan.

## Out of scope
- Alerting/notification, retensi khusus, laporan/ekspor data ONU mentah, enkripsi password, multi-user/RBAC, port ke Go collector.
