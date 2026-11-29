# Integrasi NetBird Client ke ZentMonitor Compose

## Tujuan

- NetBird opsional. Mode normal tetap `docker compose up -d` dari folder `deployments/`,_stack tidak berubah.
- Mode NetBird aktif hanya dari `.env` (`NETBIRD=true`, `COMPOSE_PROFILES=netbird`, `COMPOSE_FILE=docker-compose.yaml:docker-compose.netbird.yaml`), perintah tetap `docker compose up -d`.
- Poller di container `server` bisa langsung reach `10.244.1.1` di belakang routing peer NetBird `100.64.0.1`, tanpa VPN host.

## Keputusan

- Dua file Compose:
  - `deployments/docker-compose.yaml`: stack existing, tidak diubah.
  - `deployments/docker-compose.netbird.yaml`: override host network untuk `server` + `timescaledb`, tambah service `netbird-client`.
- `COMPOSE_FILE` dan `COMPOSE_PROFILES` ditaruh di `deployments/.env`; keduanya dibaca Compose sebelum service di-resolve. `NETBIRD=true` dipakai sebagai penanda manusia + validasi dokumen, bukan sakelar otomatis (Compose tidak bisa menginterpolasi keduanya dari variabel lain di `.env` yang sama).
- Semua path di `COMPOSE_FILE` relatif terhadap direktori place first compose file = `deployments/`, jadi `docker-compose.yaml:docker-compose.netbird.yaml`.
- `NETBIRD_SETUP_KEY` wajib (fail-fast `:?`) hanya saat service NetBird ikut aktif (profile `netbird`).
- Poller tidak diubah: koneksi keluar dari proses `server`, jadi host network membuat traffic mengikuti route NetBird.

## Langkah Implementasi

1. `deployments/.env.example`
   - Tambah blok NetBird:

     ```dotenv
     # --- NetBird (opsional) ---
     # Mode normal: NETBIRD=false, COMPOSE_PROFILES=, COMPOSE_FILE kosong.
     # Mode NetBird: NETBIRD=true, COMPOSE_PROFILES=netbird,
     #               COMPOSE_FILE=docker-compose.yaml:docker-compose.netbird.yaml
     NETBIRD=false
     COMPOSE_PROFILES=
     COMPOSE_FILE=

     # Wajib saat NETBIRD=true. Dashboard > Settings > Setup Keys.
     NETBIRD_SETUP_KEY=change-me
     # Kosong = NetBird Cloud. Isi untuk self-hosted: https://api.example.com:443
     NETBIRD_MANAGEMENT_URL=
     NETBIRD_HOSTNAME=zentmonitor
     NETBIRD_IMAGE=netbirdio/netbird:latest
     ```

2. `deployments/docker-compose.netbird.yaml` (baru)
   - `netbird-client`:
     - `profiles: ["netbird"]`
     - `image: ${NETBIRD_IMAGE:-netbirdio/netbird:latest}`, `container_name: zentmonitor-netbird`, `hostname: ${NETBIRD_HOSTNAME:-zentmonitor}`, `restart: unless-stopped`
     - `network_mode: host`
     - `cap_add: [NET_ADMIN, SYS_ADMIN, SYS_RESOURCE]`, `devices: ["/dev/net/tun:/dev/net/tun"]`
     - `environment`: `NB_SETUP_KEY: ${NETBIRD_SETUP_KEY:?NETBIRD_SETUP_KEY wajib saat NETBIRD=true}`, `NB_MANAGEMENT_URL: ${NETBIRD_MANAGEMENT_URL:-}`, `NB_HOSTNAME: ${NETBIRD_HOSTNAME:-zentmonitor}`
     - `volumes: [netbird-client:/var/lib/netbird]`
     - `healthcheck`: `netbird status --check ready` (interval 30s, timeout 5s, retries 5, start_period 30s)
   - `server` override:
     - `network_mode: host`
     - `HTTP_ADDR: ":${HTTP_PORT:-8080}"` (host network, `ports:` tidak dipakai)
     - `DATABASE_HOST: 127.0.0.1`, `DATABASE_PORT: "5432"`
     - `depends_on`: `timescaledb: condition: service_healthy`, `netbird-client: condition: service_healthy`
   - `timescaledb` override:
     - `network_mode: host`
     - hapus `ports:` (host mode mengabaikannya); DB listen `127.0.0.1:5432`
     - healthcheck tetap `pg_isready`
   - `volumes`: `netbird-client:`

3. `README.md`
   - Bagian Docker: dua mode, contoh `.env`, perintah `docker compose up -d` dari `deployments/`, catatan `COMPOSE_PROFILES`/`COMPOSE_FILE`以及对 `NETBIRD` penanda.

## Wiring Dashboard NetBird (di luar repo)

- Buat **Network** dengan resource `10.244.1.0/24`; tambahkan peer `100.64.0.1` sebagai routing peer. Masquerade default (on) cukup — tidak perlu return route di subnet tujuan.
- Policy: grup peer `zentmonitor` → resource `10.244.1.0/24` untuk ICMP + port yang dipakai poller (SNMP 161, HTTP/HTTPS sesuai target).
- Target di ZentMonitor pakai IP `10.244.1.1`, bukan IP overlay `100.64.0.1`.
- Jika policy ke resource hanya mengizinkan port tertentu, `ping` gagal bukan berarti route mati — ICMP butuh izin tersendiri.

## Validasi

- Mode normal: `NETBIRD=false`, `COMPOSE_PROFILES=`, `COMPOSE_FILE=` → `docker compose config`, `docker compose up -d`, `curl localhost:8080/healthz` = 200.
- Mode NetBird: isi `.env` seperti di atas → `docker compose config`, `docker compose up -d`.
- `docker exec zentmonitor-netbird netbird status`: Management Connected, peer `100.64.0.1` Connected, route `10.244.1.0/24` muncul.
- Dari container `server`: `ping 10.244.1.1`, `curl -v telnet://10.244.1.1:<port>`.
- UI/API: tambah target ICMP/SNMP `10.244.1.1`, tunggu satu interval, cek `/api/metrics/latest`.

## Risiko / Catatan

- `network_mode: host` berarti NetBird client mengubah route, fwmark, dan aturan firewall **host**. Jika VPS punya VPN lain, bisa konflik; `NB_FWMARK_BASE` membantu memindahkan mark range. Alternatif isolasi (namespace khusus) ditunda.
- Setup key NetBird sekali pakai untuk enroll; identitas tersimpan di volume `netbird-client`. Jangan hapus volume tanpa regenerate key.
- `NB_MANAGEMENT_URL` kosong → Cloud. Self-hosted wajib URL lengkap dengan skema + port.
- Perpindahan mode normal ↔ NetBird mengganti network mode container → `docker compose up -d` akan recreate container; jadwalkan saat maintenance singkat.
- Tidak ada perubahan kode backend dan tidak ada migrasi DB.
