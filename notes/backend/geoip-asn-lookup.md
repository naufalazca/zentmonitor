# Notes: IP Ownership, ASN & Geolocation (IPinfo Lite)

## Ringkasan

Setiap target (device) menampilkan pemilik IP (AS), AS Number, dan negara.
Data diambil dari **IPinfo Lite MMDB lokal** (offline), disimpan di kolom baru
tabel `targets`, lalu ditampilkan di UI devices. Database MMDB bisa diunduh
otomatis harian oleh server.

**Batasan Lite:** hanya tingkat **negara + ASN**. Tidak ada city (butuh tier
berbayar). Field: `asn`, `as_name`, `as_domain`, `country_code`, `country`.

**Lisensi:** IPinfo Lite = CC-BY-SA 4.0 → UI **wajib** menampilkan atribusi
"powered by IPinfo" (link ke ipinfo.io). Sudah ada di list & form dialog.

**Field MMDB asli (terverifikasi):** `asn` (`AS13335`), `as_name`
(`Cloudflare, Inc.`), `as_domain` (`cloudflare.com`), `country` (**kode** 2
huruf `AU`), `country_name` (`Australia`), `continent`. Tidak ada key
`country_code` — kode negara ada di `country`.

## Konsep alur

1. Client POST/PUT target → `TargetService.Create/Update`.
2. Validasi config lolos.
3. `enrichGeo` ambil host dari `config.host` (icmp/snmp; script tak punya → skip).
4. Host adalah IP literal (`net.ParseIP`) & GeoIP siap → `Lookup` baca MMDB.
5. Isi kolom geo; selesai. Kalau DB tidak ada / host hostname / lookup miss →
   kolom tetap `NULL` (non-fatal, tidak pernah memblokir create/update).
6. Background updater (jika aktif) unduh MMDB baru tiap interval → swap atomik.

Lookup **offline**, tidak memanggil API per request. Token hanya untuk download.

## Yang perlu disetting

### Lokal (tanpa Docker)

`backend/.env`:

```env
GEOIP_DB_PATH=./country_asn.mmdb      # path file MMDB
GEOIP_AUTO_UPDATE=true                # unduh otomatis
GEOIP_UPDATE_INTERVAL=24              # jam
IPINFO_TOKEN=                         # token gratis dari ipinfo.io/signup
```

- Punya token → isi `IPINFO_TOKEN`; updater unduh saat startup + tiap interval.
- Tanpa token → unduh `country_asn.mmdb` manual dari IPinfo, taruh di
  `GEOIP_DB_PATH`, set `GEOIP_AUTO_UPDATE=false`.
- `GEOIP_DB_PATH` kosong → fitur geo mati total (kolom tetap `NULL`).

### Docker Compose (`deployments/`)

`docker-compose.yaml` sudah menyediakan:
- env `GEOIP_DB_PATH` (default `/data/geoip/country_asn.mmdb`),
  `GEOIP_AUTO_UPDATE`, `GEOIP_UPDATE_INTERVAL`, `IPINFO_TOKEN`;
- named volume **`geodb`** yang di-mount ke `/data/geoip` (persist lintas
  restart/deploy; updater mengisi sendiri).

`deployments/.env` yang perlu diisi:

```env
IPINFO_TOKEN=<token gratis>
GEOIP_DB_PATH=/data/geoip/country_asn.mmdb   # default, boleh dibiarkan
GEOIP_AUTO_UPDATE=true
GEOIP_UPDATE_INTERVAL=24
# GEOIP_PATH=/www/server/zentmonitor/geoip    # opsional: bind mount host
```

- Deploy: set `IPINFO_TOKEN` → `docker compose up -d`. Updater langsung unduh
  saat start (tidak menunggu interval), jadi volume kosong terisi tanpa restart.
- Backup/inspeksi volume:
  `docker run --rm -v deployments_geodb:/d alpine ls -l /d`
  (nama volume = `<project>_geodb`, cek `docker volume ls`).
- Opsi bind mount: isi `GEOIP_PATH` ke path host → MMDB ada di host (mudah
  backup aaPanel), updater tetap menulis ke path itu.

## File yang berubah

| File | Perubahan |
|------|-----------|
| `backend/migrations/00011_target_geo.sql` | 5 kolom nullable: `ip_asn, as_name, as_domain, country_code, country` (idempotent `IF NOT EXISTS`) |
| `backend/models/model.go` | `GeoFields` di-embed di `Target` (`*string`, flatten JSON) |
| `backend/models/targets.go` | `targetCols`, INSERT/UPDATE, `scanTarget`/`scanTargets` |
| `backend/services/geoip.go` | `GeoIP`: `NewGeoIP`, `Lookup`, `StartAutoUpdate`, `refresh`, `Close` |
| `backend/services/targets.go` | `enrichGeo` + `configHost` dipanggil di Create/Update |
| `backend/config/config.go` | 4 env GeoIP |
| `backend/main.go` | wire `NewGeoIP` → `NewTargetService`, jalankan updater, `defer Close` |
| `backend/go.mod` | `github.com/oschwald/maxminddb-golang` |
| `frontend/lib/api.ts` | field geo opsional di `Target` |
| `frontend/app/devices/page.tsx` | kolom "AS / Negara" + atribusi IPinfo |
| `frontend/components/devices/device-form-dialog.tsx` | blok pemilik IP read-only + atribusi |
| `deployments/docker-compose.yaml` | env GeoIP + volume `geodb` |
| `deployments/.env.example` | dokumentasi blok GeoIP |

## Perilaku penting

- **Lib:** pakai `maxminddb-golang` langsung (bukan `geoip2-golang`) karena
  MMDB IPinfo pakai field custom (`maxminddb:"asn"` dll).
- **Not-ready:** DB tidak ada/korup saat start → `Ready()=false`, lookup = nil,
  warning di log; CRUD tetap jalan.
- **Swap aman:** unduh ke temp → buka/verifikasi → `os.Rename` → reload reader;
  reader lama hidup sampai file baru terbukti valid. Download gagal = DB lama
  tetap dipakai, retry interval berikut.
- **IPv6:** didukung (lookup `net.IP`).
- **Hostname:** bukan IP literal → skip (tetap `NULL`).

## Verifikasi

```bash
cd backend && go build ./... && go test ./...
cd frontend && npm run lint && npx tsc --noEmit && npm run build
```

Test ada di `backend/services/geoip_test.go`: not-ready no-op, hostname skip,
`configHost` ekstraksi, `enrichGeo` nil-safe.

## TODO / belum diverifikasi

- **URL download** `https://ipinfo.io/data/free/country_asn.mmdb?token=` — sudah
  dipakai & berhasil unduh (~22MB). Konfirmasi ulang bila IPinfo ubah path.
- `docker compose config` belum dijalankan di mesin build (docker tak tersedia);
  jalankan di server untuk konfirmasi final YAML.

## Out of scope

- City-level geolocation (butuh IPinfo berbayar).
- Fallback API eksternal (pakai MMDB lokal saja).
- Tabel cache `ip_geo` terpisah.
- Endpoint `GET /targets/{id}/geo` on-demand.
