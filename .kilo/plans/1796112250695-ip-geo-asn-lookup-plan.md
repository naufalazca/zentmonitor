# IP Ownership, AS Number & Geolocation Lookup (IPinfo Lite)

## Goal
Setiap target monitoring (device) menampilkan pemilik IP (AS), AS Number, dan
negara. Data di-lookup dari **IPinfo Lite MMDB lokal** saat target dibuat/di-update,
disimpan di kolom baru pada tabel `targets`, tampil di UI devices. DB MMDB
auto-update harian.

## Decisions (locked)
- Sumber: **IPinfo Lite** MMDB lokal (offline, gratis, CC-BY-SA 4.0 → wajib atribusi "powered by IPinfo"). Lib `github.com/oschwald/geoip2-golang` (baca MMDB IPinfo).
- **Lite = country-level + ASN SAJA. TIDAK ada city** (city butuh tier berbayar). Field tersedia: `asn`, `as_name`, `as_domain`, `country_code`, `country`, `continent`.
- Auto-update harian via goroutine + swap atomik (rename temp → path). Butuh `IPINFO_TOKEN` untuk download.
- Lookup saat `createTarget`/`updateTarget`; host diambil dari `config.host` (icmp/snmp).
- Simpan hasil di kolom `targets` (bukan tabel terpisah).
- Migration via goose, TANPA timestamp manual (file `00011_*.sql`).
- Field disimpan: `ip_asn` (TEXT, e.g. "AS13335"), `as_name`, `as_domain`, `country_code`, `country`.
- Atribusi IPinfo wajib tampil di UI (link ke ipinfo.io).

## Affected boundaries
- `backend/migrations/` — migration baru `00011_target_geo.sql`.
- `backend/models/model.go` — field baru di `Target` struct.
- `backend/models/targets.go` — `targetCols`, INSERT/UPDATE/scan.
- `backend/services/geoip.go` — service baru (lookup + auto-updater).
- `backend/services/targets.go` — panggil lookup di Create/Update.
- `backend/config/config.go` — env `GEOIP_DB_PATH`, `GEOIP_AUTO_UPDATE`, `GEOIP_UPDATE_INTERVAL`, `IPINFO_TOKEN`.
- `backend/main.go` — wire GeoIP service + start/stop updater.
- `backend/go.mod` / `go.sum` — dep `geoip2-golang`.
- `frontend/components/devices/` — tampilkan ASN/negara + atribusi IPinfo di form & list.
- `frontend/lib/` (API types) — tambah field di tipe `Target`.

## Data flow
1. Client POST/PUT target → `createTarget`/`updateTarget`.
2. Service ekstrak `host` dari `config` (icmp/snmp: `json:"host"`).
3. Jika host IP literal & GeoIP ready → lookup ASN/name/domain/country via MMDB.
4. Simpan ke kolom baru; gagal lookup → field kosong (non-fatal, log warn).
5. Hostname (bukan IP) → skip lookup, field kosong.
6. Updater goroutine: tiap interval, download MMDB IPinfo baru → swap → reload reader.

## MMDB IPinfo — catatan implementasi
- IPinfo Lite MMDB berisi field custom (`asn`, `as_name`, `as_domain`, `country`, `country_code`, `continent`). Baca via `geoip2.Reader` + struct `net.IP` lookup; field diakses lewat record struct dgn tag `maxminddb:"..."`.
- Verifikasi nama field MMDB aktual saat implementasi (bisa beda dari JSON API). Jika `geoip2-golang` tak cocok, pakai `github.com/oschwald/maxminddb-golang` langsung + struct custom.
- Download URL format IPinfo Lite: `https://ipinfo.io/data/free/country_asn.mmdb?token=...` (konfirmasi path persis di docs IPinfo saat implementasi).

## Failure modes / validation
- MMDB belum ada saat startup → GeoIP "not ready"; lookup no-op (field kosong), tidak crash.
- File MMDB korup → swap ditolak, reader lama tetap, log error.
- Download gagal (no internet / token invalid) → retry interval berikut, reader lama tetap.
- Hostname bukan IP → skip (`net.ParseIP`).
- IPv6 → didukung; field ASN/country tetap terisi.
- Test: `backend/services/geoip_test.go` (parse IP, hostname skip, not-ready no-op),
  `backend/services/targets_test.go` (create mengisi field saat GeoIP ready),
  `backend/models/targets_test.go` (roundtrip kolom baru).

## Task list (ordered)
1. **Migration** `backend/migrations/00011_target_geo.sql`:
   goose Up `ALTER TABLE targets ADD COLUMN IF NOT EXISTS ip_asn TEXT, as_name TEXT, as_domain TEXT, country_code TEXT, country TEXT;` + Down `DROP COLUMN ...`.
2. **Model** `backend/models/model.go`: field `IPASN/ASName/ASDomain/CountryCode/Country *string` (json `ip_asn`,`as_name`,`as_domain`,`country_code`,`country`).
3. **Model CRUD** `backend/models/targets.go`: update `targetCols`, `CreateTarget` INSERT, `UpdateTarget` UPDATE, `scanTarget` Scan.
4. **Config** `backend/config/config.go`: `GeoIPDBPath env("GEOIP_DB_PATH","")`, `GeoIPAutoUpdate envBool("GEOIP_AUTO_UPDATE",true)`, `GeoIPUpdateInterval envInt("GEOIP_UPDATE_INTERVAL",24)` (jam), `IPInfoToken env("IPINFO_TOKEN","")`.
5. **GeoIP service** `backend/services/geoip.go`:
   - `type GeoIP struct { mu sync.RWMutex; db *maxminddb.Reader; path string; token string }`
   - `NewGeoIP(path, token) (*GeoIP, error)` — buka reader jika path ada; else ready=false.
   - `Lookup(ip string) GeoResult` — parse IP, query record; `Ready()` guard.
   - `StartAutoUpdate(ctx, interval)` — ticker download IPinfo MMDB; atomic swap; reload.
   - `Close()`.
6. **Service integration** `backend/services/targets.go`: `TargetService` terima `*GeoIP`; di Create/Update setelah validasi, ekstrak host, `Lookup`, isi field.
7. **Wiring** `backend/main.go`: `geo := services.NewGeoIP(cfg.GeoIPDBPath, cfg.IPInfoToken)`; `go geo.StartAutoUpdate(...)`; `defer geo.Close()`; inject ke `NewTargetService`.
8. **Deps**: `cd backend && go get github.com/oschwald/maxminddb-golang@latest && go mod tidy`.
9. **Frontend types**: tambah field opsional di tipe `Target` (`frontend/lib/`).
10. **Frontend UI** `frontend/components/devices/`: tampilkan ASN/name/country (read-only) di `device-form-dialog.tsx` & list `app/devices/page.tsx`; tambah atribusi "IP data powered by IPinfo" (link ipinfo.io).
11. **Tests**: tulis test di failure-modes; jalankan `cd backend && go test ./...` dan `cd frontend && npm run lint/build`.

## Open questions / out of scope
- **City-level geo: OUT OF SCOPE** (IPinfo Lite tak punya; butuh tier berbayar). Negara + ASN saja.
- API eksternal fallback: OUT OF SCOPE (MMDB lokal saja).
- Tabel cache `ip_geo` terpisah: OUT OF SCOPE.
- On-demand endpoint `/targets/{id}/geo`: OUT OF SCOPE.
- **IPinfo Lite GRATIS** (country+ASN), CC-BY-SA 4.0 → **wajib atribusi**. Butuh token gratis (signup ipinfo.io) untuk auto-update download.
- Jika belum daftar: isi `GEOIP_DB_PATH` manual + `GEOIP_AUTO_UPDATE=false`; aktifkan auto-update saat token ada.
- Script (kind `script`) tak punya `config.host` → selalu skip lookup.
- **MaxMind tidak dipakai lagi** (diganti IPinfo Lite).

## Note
Implementasi butuh source edits + mutating commands → jalankan dengan agent implementation-capable.