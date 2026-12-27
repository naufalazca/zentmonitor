# ZentMonitor

Platform monitoring jaringan dan perangkat (poller + REST backend + web UI) dalam **satu binary Go**. Proses tunggal ini menjalankan engine polling (`ICMP`, `SNMP`, script `Python`), collector **NetFlow/IPFIX**, **auto-discovery topologi**, menyajikan REST API (`/api`), sekaligus melayani antarmuka web **Next.js** (static export) dari satu origin yang sama.

Autentikasi menggunakan **JWT per pengguna** dengan tiga role RBAC:
- **`superadmin`** — akses penuh (kelola user, corporate, konfigurasi SLA/logo, layout dashboard, monitoring server, hapus data).
- **`manager`** — operasional (tambah/ubah perangkat, kredensial OLT, vendor, insiden/RFO, lihat log masalah, topologi, dan kelola notifikasi; tanpa hapus permanen).
- **`client`** — read-only dan dibatasi hanya pada perangkat milik `corporate_id` masing-masing.

---

## Fitur Utama

- **Polling Multi-Protokol**: `ICMP` (latency, jitter, packet loss, status up/down), `SNMP` v1/v2c (profile per vendor seperti MikroTik, auto-discovery interface & OID), dan collector **`script` Python** (termasuk scraper **OLT C-Data**).
- **NetFlow / IPFIX Collector (UDP)**: menerima flow v5/v9/IPFIX, mengelompokkan trafik per AS dan IP dengan lookup negara/ASN lokal, serta kebijakan retensi otomatis 14 hari pada TimescaleDB.
- **Auto-Discovery Topologi Jaringan**: memindai tabel tetangga SNMP (`LLDP-MIB`, `MikroTik mtxrNeighborTable`, `Cisco CDP-MIB`), mengkorelasikan link L2/L3 (termasuk penyederhanaan unmanaged bridge), overlay trafik/status live, dan posisi node yang dapat disimpan.
- **Availability, SLA & Insiden (RFO PDF)**: perhitungan uptime harian & bulanan berbasis kebijakan SLA yang dapat dikonfigurasi, pencatatan insiden manual + catatan tindakan (+ foto opsional di Cloudflare R2), ekspor laporan **RFO PDF** dan **Traffic Usage PDF**.
- **Log Masalah & Notifikasi**: pencatatan kegagalan poller dan error aplikasi (`5xx`/panic), notifikasi browser via **Web Push (VAPID)**, serta **Webhook** (mis. ke n8n) saat perangkat down.
- **GeoIP & ASN Enrichment**: lookup lokal IPinfo Lite MMDB (`country_asn.mmdb`) dengan auto-update berkala.
- **Dashboard Kustom**: papan widget per user (`stats`, `devices`, `health`, `graph`, `card`) yang diatur oleh `superadmin`.
- **Self-Monitoring**: endpoint `/api/monitoring` (halaman `/monitoring`) untuk memantau metrik HTTP, kesehatan database/TimescaleDB, jumlah baris NetFlow, dan kesegaran poller.

---

## Arsitektur & Struktur Proyek

Monorepo dengan manifest dan `.env` terpisah di masing-masing aplikasi (`go.mod` / `go.sum` / `.env` ada di dalam `backend/`, bukan di root).

```text
request  → controllers → services → models → PostgreSQL / TimescaleDB
poller   → (background worker pool)  → models → PostgreSQL / TimescaleDB
netflow  → (UDP listener :2055)      → models → PostgreSQL / TimescaleDB
topology → (SNMP neighbor runner)    → models → PostgreSQL / TimescaleDB
```

```text
zentmonitor/
├── backend/
│   ├── main.go             # Entrypoint: API + poller + NetFlow + topology + retention
│   ├── config/             # Loader env var (config.go) & pembentuk DSN PostgreSQL
│   ├── controllers/        # Router chi, handler HTTP, JWT/RBAC, login throttle, PDF
│   ├── services/           # Logika bisnis (+ services/pdf/ untuk render RFO & traffic PDF)
│   ├── models/             # Struct tabel, pool pgx, migration runner, query & cagg
│   ├── migrations/         # SQL goose (embedded, 00001..00038)
│   ├── poller/             # Scheduler, worker pool, collector (icmp/snmp/script), discovery
│   ├── netflow/            # Listener UDP NetFlow v5/v9/IPFIX + agregasi
│   ├── topology/           # Collector LLDP/CDP/MikroTik, correlator, scheduler
│   ├── snmpoid/            # Profil OID per vendor (mikrotik/, oids.json)
│   ├── scripts/            # Helper script Python (example_metric.py, olt_cdata/)
│   └── tools/snmpdump/     # Utilitas walk/debug SNMP
├── frontend/               # Next.js App Router (output: "export"), disajikan Go
│   ├── app/                # Route tipis (15 halaman)
│   ├── components/         # ui/, layout/, features/<domain>/
│   ├── hooks/              # Hook bersama (use-session.ts, dll.)
│   └── lib/                # Client API per domain (lib/api/) & utilitas
├── deployments/            # Dockerfile, docker-compose.yaml, override NetBird, .env.example
├── docs/                   # API.md & BACKEND.md
├── notes/backend/          # Catatan operasional (TimescaleDB, GeoIP, grafik, dll.)
└── ARCHITECTURE.md         # Konvensi struktur & layer proyek
```

---

## Persiapan Sebelum Menyalakan Aplikasi

Gunakan checklist ini sebelum menjalankan aplikasi pertama kali agar tidak gagal saat startup atau kehilangan fitur penting.

### 1. Kebutuhan Wajib

| Kebutuhan | Keterangan |
|-----------|------------|
| **Runtime** | **Docker & Docker Compose** (direkomendasikan). Jika menjalankan lokal tanpa Docker: **Go 1.26+**, **Node.js 22+ & npm**, dan **Python 3** (untuk target berjenis `script`, misalnya OLT C-Data). |
| **Database** | **PostgreSQL 16**. Sangat disarankan memakai **TimescaleDB** (`timescale/timescaledb:*-pg16`) untuk *hypertable*, *compression*, *continuous aggregate*, dan *retention* NetFlow. Aplikasi tetap berjalan di PostgreSQL biasa sebagai fallback, tetapi tanpa optimasi time-series. |
| **File Environment** | Salin `deployments/.env.example` → `deployments/.env` (Docker) atau `backend/.env.example` → `backend/.env` (lokal). Jangan commit file `.env`. |
| **Kredensial DB & Admin** | Wajib isi **`DB_PASSWORD`**, **`AUTH_USERNAME`**, dan **`AUTH_PASSWORD`** (di Docker Compose ketiganya *fail-fast* jika kosong). `AUTH_*` hanya dipakai **sekali** saat tabel `users` masih kosong untuk membuat `superadmin` pertama. |
| **`JWT_SECRET`** | **Wajib** saat `APP_ENV=production` (Compose default mengatur `APP_ENV=production`). Buat string acak panjang dengan `openssl rand -hex 32`. Jika kosong di mode dev, server membuat secret acak baru tiap restart sehingga semua sesi login ikut batal. |
| **Port & Jaringan** | Pastikan port **TCP `8080`** (HTTP UI/API), **TCP `5433`** (host psql di Compose, bind `127.0.0.1`), dan **UDP `2055`** (NetFlow, jika digunakan) tidak bentrok. Pastikan mesin/container punya akses outbound **ICMP**, **UDP `161`** (SNMP), dan **HTTPS** ke target OLT/device yang dipantau. |
| **Izin Tulis Direktori Logo** | Server membuat direktori induk dari `COMPANY_LOGO` saat startup (default `/data/logo/company.png`). Di Docker Compose ini sudah ditangani named volume `logo` (atau set `LOGO_PATH` ke folder host yang writable). Di lokal non-Docker, pastikan path ini dapat ditulis user aplikasi atau arahkan ke folder lokal (mis. `./data/logo/company.png`). |

### 2. Reverse Proxy & HTTPS (Wajib untuk Production)

- Di `deployments/docker-compose.yaml`, port HTTP aplikasi hanya di-bind ke **`127.0.0.1:${HTTP_PORT:-8080}:8080`** (sengaja tidak dibuka ke `0.0.0.0`). Siapkan reverse proxy (mis. Nginx / aaPanel / Caddy / Cloudflare) di depan server untuk TLS/HTTPS dan routing ke `http://127.0.0.1:8080`.
- HTTPS di production juga **wajib** jika mengaktifkan **Web Push (VAPID)** di browser.
- Jika memakai proxy/Cloudflare, header IP klien asli hanya dipercaya dari peer tepercaya (loopback Nginx atau edge Cloudflare) untuk mencegah bypass *rate limit* login.

### 3. Persiapan Opsional (Sesuai Fitur yang Diaktifkan)

Semua fitur di bawah mati dengan aman jika dibiarkan kosong.

| Fitur | Yang Harus Disiapkan | Env Terkait |
|-------|----------------------|-------------|
| **GeoIP & ASN (IPinfo Lite)** | Daftar token gratis di [ipinfo.io/signup](https://ipinfo.io/signup) agar server dapat mengunduh `country_asn.mmdb` otomatis. Tanpa token, auto-update mati dan Anda harus menaruh file MMDB manual di volume. | `GEOIP_DB_PATH`, `IPINFO_TOKEN`, `GEOIP_AUTO_UPDATE`, `GEOIP_UPDATE_INTERVAL`, `GEOIP_PATH` |
| **Foto Tindakan Insiden (Cloudflare R2)** | Buat bucket R2 **private** dan API token dengan izin *Object Read & Write*. **Keempat variabel harus diisi semua atau dikosongkan semua** (server menolak startup jika hanya sebagian yang diisi). | `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` |
| **Web Push Notifikasi Browser (VAPID)** | Buat pasangan key sekali menggunakan `webpush.GenerateVAPIDKeys()` (dari `github.com/SherClockHolmes/webpush-go`). **Public & private key wajib diisi berpasangan.** Isi `VAPID_SUBJECT` dengan `https://...` atau `mailto:...`. Memerlukan HTTPS. | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_ALLOWED_HOSTS` |
| **Webhook Device Down (mis. n8n)** | Siapkan endpoint HTTP/HTTPS penerima JSON POST (`{"event","device","vendor","cid","kind","at"}`, tanpa kredensial/IP/SNMP community). Atur secret opsional yang dikirim via header `X-Zentmonitor-Secret`. | `NOTIFY_WEBHOOK_URL`, `NOTIFY_WEBHOOK_SECRET` |
| **NetFlow / IPFIX dari Router Remote** | Default Compose bind ke `127.0.0.1:2055/udp`. Untuk menerima dari router LAN/remote, ubah `NETFLOW_BIND` ke IP LAN/VPS (atau `0.0.0.0`) dan **batasi firewall host hanya ke IP router** karena UDP NetFlow tidak terautentikasi. Tambahkan subnet publik sisi lokal di `NETFLOW_LOCAL_PREFIXES`. | `NETFLOW_BIND`, `NETFLOW_PORT`, `NETFLOW_LISTEN`, `NETFLOW_LOCAL_PREFIXES` |
| **NetBird VPN Routing Peer** | **Linux host saja** dengan `/dev/net/tun` aktif (di Proxmox LXC, expose dulu via konfigurasi LXC). Siapkan *single-use Setup Key* dari dashboard NetBird serta network/policy ke subnet target (izinkan port SNMP/HTTPS dan aturan ICMP terpisah). | `NETBIRD`, `COMPOSE_PROFILES`, `COMPOSE_FILE`, `NETBIRD_SETUP_KEY`, `NETBIRD_MANAGEMENT_URL`, `NETBIRD_HOSTNAME`, `NETBIRD_IMAGE` |
| **Bind Mount Host untuk Backup (aaPanel)** | Opsional jika tidak ingin memakai Docker named volume. Siapkan folder absolut di host sebelum `docker compose up`. | `PGDATA_PATH`, `GEOIP_PATH`, `LOGO_PATH` |
| **OLT C-Data (Script Collector)** | Pastikan perangkat OLT dapat dijangkau via HTTPS dari server. Kredensial login OLT nanti dimasukkan lewat UI `/credentials` (bukan lewat `.env`). | `PYTHON_BIN` (sudah `python3` di image Docker) |

> [!TIP]
> Generate `JWT_SECRET` cepat di Linux/macOS/WSL: `openssl rand -hex 32`
> atau di PowerShell: `[Convert]::ToHexString((1..32 | ForEach-Object { Get-Random -Max 256 })).ToLower()`

---

## Cara Menyalakan Aplikasi

### Opsi A — Docker Compose (Direkomendasikan)

Image tunggal berisi backend Go + hasil static export frontend Next.js + Python 3. Compose otomatis membaca `deployments/.env` dari direktori kerja `deployments/`.

```bash
cd deployments
cp .env.example .env
# Edit .env: WAJIB ganti DB_PASSWORD, AUTH_USERNAME, AUTH_PASSWORD, JWT_SECRET
# Sesuaikan juga TSDB_IMAGE (pin versi stabil di production, mis. timescale/timescaledb:2.17.2-pg16)

docker compose up -d --build
curl http://127.0.0.1:8080/healthz
```

Respon sukses healthcheck: `{"status":"ok"}`.

- **Build cache**: Dockerfile memakai BuildKit cache mount (Go cache, npm cache, `.next/cache`), sehingga rebuild setelah perubahan backend jauh lebih cepat.
- **Production dari GHCR**: set `SERVER_IMAGE=ghcr.io/<USER>/zentmonitor:<TAG>` di `deployments/.env`, sesuaikan/hapus `pull_policy: build` pada `deployments/docker-compose.yaml` agar `docker compose pull` mengambil image registry, lalu jalankan `docker compose pull && docker compose up -d`.
- **Migrasi otomatis**: `MIGRATE_ON_START=true` aktif di Compose, sehingga skema database (dan ekstensi/hypertable TimescaleDB bila tersedia) otomatis dipasang saat server start.
- **Resource DB**: container `timescaledb` dibatasi 2 GB RAM dengan `TS_TUNE_MEMORY=2048MB` dan override `-c` (`shared_buffers=512MB`, dll.) agar tidak ter-tune mengikuti RAM host.

#### Mengaktifkan NetBird (Opsional)

Tambahkan pada `deployments/.env`:

```dotenv
NETBIRD=true
COMPOSE_PROFILES=netbird
COMPOSE_FILE=docker-compose.yaml:docker-compose.netbird.yaml
NETBIRD_SETUP_KEY=<setup-key-dari-dashboard-netbird>
# NETBIRD_MANAGEMENT_URL=https://api.example.com:443   # kosong = NetBird Cloud
```

Lalu jalankan `docker compose up -d` dari `deployments/`. Container `zentmonitor-netbird` berjalan di `network_mode: host` untuk memasang route NetBird di host; `server` dan `timescaledb` tetap di bridge network. Jangan hapus volume `netbird-client` tanpa membuat setup key baru karena key bersifat *single-use*. Untuk kembali ke mode normal, kembalikan ketiga variabel ke `false` / kosong.

### Opsi B — Lokal (Development)

#### 1. Jalankan PostgreSQL / TimescaleDB

TimescaleDB tidak tersedia native di Windows; jalankan lewat Docker (Linux/macOS/WSL):

```bash
docker run -d --name zentmonitor-tsdb \
  --restart unless-stopped \
  -e POSTGRES_USER=zentmonitor \
  -e POSTGRES_PASSWORD=zentmonitor \
  -e POSTGRES_DB=zentmonitor \
  -p 5433:5432 \
  -v zentmonitor_pgdata:/var/lib/postgresql/data \
  timescale/timescaledb:latest-pg16
```

*(Alternatif: pakai PostgreSQL biasa — kode otomatis memakai tabel fallback jika ekstensi TimescaleDB tidak ditemukan. Detail lihat [notes/backend/timescaledb-not-installed-in-development.md](notes/backend/timescaledb-not-installed-in-development.md).)*

#### 2. Jalankan Backend

Pastikan dijalankan dari folder `backend/` agar `go.mod` dan `.env` terbaca:

```bash
cd backend
cp .env.example .env
# Edit DATABASE_HOST, DATABASE_PORT (5433 jika memakai Docker di atas),
# DATABASE_USERNAME, DATABASE_PASSWORD, DATABASE_NAME, dan AUTH_PASSWORD.
# Pada Windows/dev, arahkan COMPANY_LOGO ke path yang writable jika perlu (mis. ./data/logo/company.png).
# Kosongkan NETFLOW_LISTEN bila port UDP 2055 tidak dibutuhkan saat dev.

go build ./...
go run .
```

#### 3. Jalankan Frontend (Mode Dev)

Di terminal terpisah:

```bash
cd frontend
cp .env.local.example .env.local   # default NEXT_PUBLIC_API_BASE_URL=http://localhost:8080
npm ci
npm run dev
```

*(Catatan: `NEXT_PUBLIC_API_BASE_URL` di-inline saat `next build`. Pada build Docker, nilainya kosong sehingga frontend memanggil API same-origin `/api`. Mengubah nilai ini pada image production mengharuskan rebuild image.)*

---

## Langkah Pertama Setelah Aplikasi Menyala

1. Buka UI melalui reverse proxy (production) atau `http://localhost:3000` (dev frontend) / `http://127.0.0.1:8080` (Docker tunggal).
2. Login menggunakan `AUTH_USERNAME` dan `AUTH_PASSWORD`.
3. **Amankan akun**: buat akun `superadmin` pribadi melalui halaman `/users`, lalu hapus akun seed awal atau ganti dengan kredensial kuat (belum ada endpoint ganti password).
4. Atur **Identitas & Logo Perusahaan** (untuk kop laporan RFO PDF) serta **Kebijakan SLA** di halaman `/settings`.
5. Tambahkan **Corporate** (jika memisahkan akses role `client`) di `/corporates` dan **Vendor** di `/vendors`.
6. (Opsional) Jika memantau OLT C-Data, tambahkan kredensial di halaman `/credentials`.
7. Tambahkan perangkat di halaman `/devices` (gunakan fitur SNMP Discover untuk memilih grup dan interface otomatis).
8. (Opsional) Jika Web Push diaktifkan, izinkan notifikasi browser agar peringatan *device down* terkirim.
9. Cek kesehatan sistem di halaman `/monitoring` (`superadmin` saja).

---

## Referensi Environment Variables

### Backend / Aplikasi (`backend/.env` atau `environment` Compose)

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `DATABASE_HOST` | `127.0.0.1` | Host PostgreSQL (`timescaledb` di Compose) |
| `DATABASE_PORT` | `5432` | Port PostgreSQL |
| `DATABASE_USERNAME` | — | Username DB |
| `DATABASE_PASSWORD` | — | Password DB |
| `DATABASE_NAME` | — | Nama database |
| `DATABASE_SSL_MODE` | `false` | `true` → `sslmode=require` |
| `HTTP_ADDR` | `:8080` | Alamat listen HTTP server |
| `POLLER_WORKERS` | `8` | Jumlah worker poller (`>= 1`) |
| `MIGRATE_ON_START` | `true` | Jalankan migrasi SQL & guard TimescaleDB saat start |
| `WEB_DIR` | — | Folder hasil static export Next.js (`/app/web` di Docker); kosong menonaktifkan static serving |
| `APP_ENV` | — | Set `production` untuk mewajibkan `JWT_SECRET` dan mematikan CORS wildcard dev |
| `JWT_SECRET` | — | Secret penandatangan token JWT (**wajib** saat `APP_ENV=production`) |
| `AUTH_USERNAME` | `admin` | Username `superadmin` awal (hanya saat tabel `users` kosong) |
| `AUTH_PASSWORD` | — | Password `superadmin` awal |
| `PYTHON_BIN` | OS default | Interpreter untuk collector `script` (`python` di Windows, `python3` di Linux/Docker) |
| `PROBLEM_RETENTION_DAYS` | `0` | Batas hari simpan baris masalah yang sudah pulih (`0` = simpan selamanya) |
| `NETFLOW_LISTEN` | `:2055` | Alamat UDP listener NetFlow v5/v9/IPFIX; kosongkan untuk mematikan |
| `NETFLOW_LOCAL_PREFIXES` | — | Daftar CIDR publik sisi lokal (pisah koma) untuk klasifikasi arah flow |
| `TOPOLOGY_ENABLED` | `true` | Aktifkan penjadwal auto-discovery topologi SNMP |
| `TOPOLOGY_SCAN_INTERVAL` | `30` | Interval scan topologi dalam menit (`>= 1`) |
| `TOPOLOGY_WORKERS` | `4` | Jumlah worker scan topologi (`>= 1`) |
| `TOPOLOGY_STALE_MISSES` | `3` | Jumlah scan gagal berturut-turut sebelum link ditandai stale (`>= 1`) |
| `TOPOLOGY_PRUNE_DAYS` | `7` | Hari sebelum link stale otomatis dihapus (`>= 1`) |
| `GEOIP_DB_PATH` | — | Path MMDB IPinfo Lite lokal (`/data/geoip/country_asn.mmdb` di Compose); kosong = nonaktif |
| `GEOIP_AUTO_UPDATE` | `true` | Auto-download MMDB berkala (butuh `IPINFO_TOKEN`) |
| `GEOIP_UPDATE_INTERVAL` | `24` | Interval refresh MMDB dalam jam |
| `IPINFO_TOKEN` | — | Token gratis IPinfo; tanpa token auto-update tidak jalan |
| `COMPANY_NAME` | PT. Sejahtera Bersama | Nama penerbit di kop PDF laporan |
| `COMPANY_LOGO` | `/data/logo/company.png` | Path file logo PNG/JPEG (maks. 5 MiB, diunggah via `POST /api/settings/logo`) |
| `R2_ACCOUNT_ID` | — | Cloudflare Account ID (foto tindakan insiden, maks. 10 MiB) |
| `R2_BUCKET` | — | Nama bucket R2 private (dibaca via proxy API ter-autentikasi) |
| `R2_ACCESS_KEY_ID` | — | Access Key ID token R2 |
| `R2_SECRET_ACCESS_KEY` | — | Secret Access Key token R2 |
| `VAPID_PUBLIC_KEY` | — | Public key VAPID untuk Web Push |
| `VAPID_PRIVATE_KEY` | — | Private key VAPID untuk Web Push |
| `VAPID_SUBJECT` | — | URI kontak VAPID (`https://...` atau `mailto:...`) |
| `PUSH_ALLOWED_HOSTS` | `fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,*.notify.windows.com` | Allowlist host push service tujuan (mendukung wildcard `*.suffix`) |
| `NOTIFY_WEBHOOK_URL` | — | URL HTTP/HTTPS webhook saat device down |
| `NOTIFY_WEBHOOK_SECRET` | — | Secret header `X-Zentmonitor-Secret` untuk webhook |
| `METRICS_CAGG_MIN_SPAN` | — | Opsional (mis. `720h`): alihkan query grafik rentang panjang ke continuous aggregate `metrics_5m` (kosong = raw) |
| `METRICS_CAGG_HOURLY_MIN_SPAN` | — | Opsional: aktifkan layer `metrics_1h` untuk rentang sangat panjang (kosong = nonaktif) |

### Tambahan Khusus Docker Compose (`deployments/.env`)

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `SERVER_IMAGE` | `zentmonitor:local` | Image server (isi image GHCR untuk deploy tanpa build) |
| `TSDB_IMAGE` | `timescale/timescaledb:latest-pg16` | Image DB (disarankan pin versi stabil di production) |
| `DB_USER` / `DB_PASSWORD` / `DB_NAME` | `zentmonitor` / *(wajib)* / `zentmonitor` | Kredensial Postgres di Compose |
| `DB_HOST_PORT` | `5433` | Port Postgres di host (hanya `127.0.0.1`) |
| `HTTP_PORT` | `8080` | Port HTTP server di host (hanya `127.0.0.1`) |
| `NETFLOW_BIND` / `NETFLOW_PORT` | `127.0.0.1` / `2055` | IP bind & port UDP NetFlow di host |
| `PGDATA_PATH` / `GEOIP_PATH` / `LOGO_PATH` | *(named volume)* | Path absolut host bila ingin bind mount |
| `NETBIRD`, `COMPOSE_PROFILES`, `COMPOSE_FILE`, `NETBIRD_*` | `false` / *(kosong)* | Mengaktifkan container override NetBird |

### Frontend (`frontend/.env.local`)

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `NEXT_PUBLIC_API_BASE_URL` | `""` (build Docker) / `http://localhost:8080` (`.env.local.example`) | Base URL API saat build time; kosong berarti same-origin `/api` |

---

## Ringkasan Collector & Halaman UI

### Collector

- **`icmp`** — `config: {host, count?, size?, privileged?, ipv6?, source?, ttl?}` → metrik `icmp.rtt_avg_ms`, `icmp.rtt_min_ms`, `icmp.rtt_max_ms`, `icmp.rtt_stddev_ms`, `icmp.jitter_ms`, `icmp.loss_pct`, `icmp.up`. Berjalan unprivileged (UDP) di Linux dan fallback raw socket di Windows.
- **`snmp`** — `config: {host, port, version, community, profile?, oids?, groups?, interfaces?, interface_labels?}`. Mendukung **v1/v2c** (v3 belum didukung). Profil tersedia di `backend/snmpoid/` (saat ini `mikrotik` + generic `oids.json`). Gunakan `POST /api/discover` untuk memindai vendor, grup, dan interface perangkat.
- **`script`** — `config: {path, args:[], env:{}, credential_id?}`. Menjalankan script Python yang mencetak JSON `{"metrics":[{"metric":..,"value":..,"labels":{..}}]}` ke stdout. Untuk **OLT C-Data** (`backend/scripts/olt_cdata/cdata.py`), kredensial disimpan di tabel `olt_credentials` dan diinjeksi sebagai `OLT_KIND`, `OLT_HOST`, `OLT_PORT`, `OLT_USER`, `OLT_PASS` (atur `timeout_seconds` jauh di atas `OLT_TIMEOUT` default 10s karena paginasi ONU/optikal 50 baris per halaman).

### Halaman Frontend

`/login`, `/dashboard`, `/devices`, `/sensor`, `/availability`, `/incidents`, `/problems`, `/flows`, `/topology`, `/credentials`, `/vendors`, `/corporates`, `/users`, `/monitoring`, `/settings`.

### API & Rate Limit

Referensi lengkap seluruh endpoint dan contoh `curl` ada di [docs/API.md](docs/API.md). Semua route `/api/*` memerlukan `Authorization: Bearer <token>` kecuali `POST /api/login` dan `GET /api/settings/logo`. Gagal login di-rate-limit per IP: **3 gagal → ban 5 menit**, lalu **15 menit**, **60 menit**, lalu **permanen** (direset saat restart proses).

---

## Verifikasi & Pengembangan

```bash
# Backend (dari backend/)
go build ./... && go vet ./... && go test ./...

# Frontend (dari frontend/)
npm run typecheck && npm run lint && npm run build
```

Migrasi baru di `backend/migrations/` memakai penomoran berurutan (`00039_...`) dan dapat dibuat dengan `goose create <name> sql`.

---

## Catatan Operasional & Batasan

- **Cadence polling**: `interval_seconds` diseragamkan **300 detik (5 menit)** untuk semua jenis target; `timeout_seconds` default **20 detik**.
- **Retensi data**: tabel `flow_ip_aggregates` dan `flow_as_aggregates` memiliki retensi otomatis **14 hari** (pada TimescaleDB). Tabel `metrics` belum memiliki kebijakan retensi (kompresi berjalan setelah 2 hari pada chunk 1 hari).
- **Ganti password user**: belum tersedia endpoint/UI ganti password; rotasi user dilakukan dengan menghapus dan membuat ulang user tersebut.
- **Statis**: frontend di-build sebagai static export; auth-guard di UI hanya sisi klien (`sessionStorage`), keamanan sebenarnya berada di API Go.
- **`/api/monitoring`**: menyimpan metrik HTTP secara in-memory (reset saat restart) dan selalu mengembalikan HTTP 200 dengan `status: "ok" | "degraded"`.
- **Backup DB**: database tidak diekspos publik; untuk akses admin/psql gunakan `127.0.0.1:5433` (via SSH tunnel).

---

## Dokumentasi Terkait

- [docs/API.md](docs/API.md) — Referensi endpoint REST API, auth, dan contoh request.
- [docs/BACKEND.md](docs/BACKEND.md) — Detail internal backend, poller, dan penyimpanan.
- [ARCHITECTURE.md](ARCHITECTURE.md) — Konvensi arsitektur monorepo & layer.
- [notes/backend/timescaledb-not-installed-in-development.md](notes/backend/timescaledb-not-installed-in-development.md) — Panduan TimescaleDB dev & production (aaPanel).
- [notes/backend/geoip-asn-lookup.md](notes/backend/geoip-asn-lookup.md) — Catatan GeoIP/ASN IPinfo Lite.
- [notes/backend/graph-range-and-bucket.md](notes/backend/graph-range-and-bucket.md) — Catatan rentang grafik, bucket, dan continuous aggregates.
- [graphify-out/GRAPH_REPORT.md](graphify-out/GRAPH_REPORT.md) — Peta knowledge graph codebase (dibangun dari commit `fad4c285`).
