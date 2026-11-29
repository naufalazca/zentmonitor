# TimescaleDB: development & production (aaPanel)

## Status

TimescaleDB **bukan syarat** agar aplikasi jalan. Kode sudah punya fallback:
bila ekstensi tidak tersedia, `metrics` tetap tabel PostgreSQL biasa dan
aplikasi normal. TimescaleDB hanya optimasi time-series (chunking, compression,
retention). Risiko sesungguhnya di production bukan "crash", tapi **pertumbuhan
data tanpa batas** dan query yang melambat bila tetap di Postgres biasa.

## Fakta (dev saat ini)

Development sekarang memakai **TimescaleDB via Docker di WSL** (bukan Laragon):

- Image `timescale/timescaledb:latest-pg16` (TimescaleDB 2.32.1) di container
  `zentmonitor-tsdb`, host port **5433** (5432 dipakai Postgres 18 lama).
- Volume `zentmonitor_pgdata` (data persist; stop/restart container aman).
- Kredensial dev: user/pass/db = `zentmonitor` / `zentmonitor` / `zentmonitor`.
- `restart=unless-stopped` + keep-alive WSL, jadi tetap hidup antar restart.
- Data lama (Postgres 18 biasa di port 5432) sudah dimigrasi ke sini:
  3 target + 208.517 metrik, `metrics` sudah **hypertable**.
- `backend/.env` → `DATABASE_PORT=5433`.

Postgres 18 lama (port 5432) masih utuh sebagai cadangan, tidak dipakai app.

> Catatan WSL: `networkingMode=Mirrored` bikin network WSL mati; pakai mode
> default (NAT/VirtioProxy). Set `vmIdleTimeout` besar agar VM tidak idle-shutdown
> (penyebab "connection refused" intermiten).

## Kenapa tidak native di Windows

TimescaleDB tidak menyediakan build native Windows resmi untuk PostgreSQL
modern. Jadi harus di server/container tersendiri (Docker, WSL, host Linux).

## Perilaku aplikasi

Dua lapis, keduanya kondisional dan aman di Postgres biasa:

1. **Migration** `migrations/00001_init.sql`
   - Jika `timescaledb` tersedia saat migrate → `CREATE EXTENSION` +
     `create_hypertable('metrics','ts')`.
   - Jika tidak → fallback `ALTER TABLE metrics ADD PRIMARY KEY (id, ts)`.

2. **Startup guard** `models/migrate.go` → `ensureTimescale()`
   Dijalankan tiap start setelah `goose up` (bila `MIGRATE_ON_START=true`),
   idempoten:
   - `CREATE EXTENSION IF NOT EXISTS timescaledb` bila server menyediakannya.
   - Jika ekstensi aktif dan `metrics` belum hypertable →
     `create_hypertable('metrics','ts', migrate_data => true, if_not_exists => true)`.
   - Semua kegagalan hanya `Warn`, tidak mematikan aplikasi.

Konsekuensi: jika TimescaleDB dipasang **belakangan**, tabel `metrics` yang
terlanjur tabel biasa akan **otomatis dikonversi** jadi hypertable saat start
berikutnya (`migrate_data => true`, data ikut dimigrasi). Tidak perlu recreate.

Log:
- `timescaledb: metrics hypertable ready`
- `timescaledb: not installed, using plain postgres (fallback table)`

## Menjalankan dev (referensi perintah)

```bash
# sekali: izin docker tanpa sudo (lalu `wsl --shutdown`)
wsl -u root usermod -aG docker naufal

wsl -e docker run -d --name zentmonitor-tsdb \
  --restart unless-stopped \
  -e POSTGRES_USER=zentmonitor -e POSTGRES_PASSWORD=zentmonitor \
  -e POSTGRES_DB=zentmonitor \
  -p 5433:5432 \
  -v zentmonitor_pgdata:/var/lib/postgresql/data \
  timescale/timescaledb:latest-pg16
```

`backend/.env`:

```env
DATABASE_HOST=127.0.0.1
DATABASE_PORT=5433
DATABASE_USERNAME=zentmonitor
DATABASE_PASSWORD=zentmonitor
DATABASE_NAME=zentmonitor
DATABASE_SSL_MODE=false
MIGRATE_ON_START=true
```

`MIGRATE_ON_START=true` wajib agar guard `ensureTimescale` jalan.

---

# Production di aaPanel

aaPanel (Linux) tidak menyediakan TimescaleDB di App Store-nya — PG yang
di-install via panel adalah **Postgres stock**. Karena itu pilih salah satu:

## Opsi A — Docker TimescaleDB (rekomendasi)

Paling aman dan bisa diprediksi. Pakai modul **Docker** aaPanel, atau langsung
`docker compose` di server.

- **Pin versi**, jangan `latest`:
  `timescale/timescaledb:2.17.x-pg16` (samakan mayor PG dengan dev/test).
- Volume di disk persisten server, mis. `/www/server/zentmonitor/pgdata`.
- **Jangan expose port DB ke publik.** Cukup jaringan Docker internal; bila
  harus TCP, bind `127.0.0.1:5433` saja dan set firewall aaPanel.
- `--restart unless-stopped`.
- Kalau backend juga Docker, gunakan `deployments/docker-compose.yaml` yang sudah
  ada (tambahkan pin tag + `restart`).

Contoh compose prod (ringkas):

```yaml
services:
  timescaledb:
    image: timescale/timescaledb:2.17.4-pg16
    restart: unless-stopped
    environment:
      POSTGRES_USER: zentmonitor
      POSTGRES_PASSWORD: ${DB_PASSWORD}   # jangan hardcode
      POSTGRES_DB: zentmonitor
    volumes:
      - /www/server/zentmonitor/pgdata:/var/lib/postgresql/data
    # tidak ada `ports:` publik; backend connect via network internal
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U zentmonitor"]
      interval: 10s
      retries: 10
  server:
    build:
      context: ..
      dockerfile: deployments/Dockerfile
    restart: unless-stopped
    environment:
      DATABASE_HOST: timescaledb
      DATABASE_PORT: "5432"
      DATABASE_USERNAME: zentmonitor
      DATABASE_PASSWORD: ${DB_PASSWORD}
      DATABASE_NAME: zentmonitor
      DATABASE_SSL_MODE: "false"
      HTTP_ADDR: ":8080"
      MIGRATE_ON_START: "true"
    depends_on:
      timescaledb:
        condition: service_healthy
```

## Opsi B — pasang extension ke PostgreSQL milik aaPanel

Bisa, tapi lebih rapuh (ikut versi PG panel; upgrade panel bisa merusak).

1. Cek versi: `SELECT version();` (mis. 16).
2. Tambah repo Timescale (packagecloud) lalu install paket yang cocok,
   mis. `timescaledb-2-postgresql-16`.
3. Set di `postgresql.conf`: `shared_preload_libraries = 'timescaledb'`
   (edit via aaPanel → Database → Config, atau `tune` tool Timescale).
4. **Restart** PostgreSQL dari panel.
5. Saat app start: `CREATE EXTENSION timescaledb` + konversi hypertable
   otomatis (guard `ensureTimescale`).

Risiko: upgrade PG via aaPanel bisa menghapus/menonaktifkan extension; wajib uji
ulang tiap upgrade. Tidak semua versi PG punya paket Timescale.

## Opsi C — Timescale Cloud (managed)

Bila tidak mau mengurus server DB: pakai Timescale Cloud / TigerData, set
`DATABASE_HOST`, `DATABASE_SSL_MODE=true`, dan izinkan IP server aaPanel.
Backup & upgrade ditangani provider.

## Checklist production (wajib, di luar Opsi A/B/C)

1. **Retention + compression** — belum ada di repo, ini gap utama. Tambah
   migration baru (`00002_...`):
   ```sql
   SELECT add_compression_policy('metrics', INTERVAL '7 days');
   SELECT add_retention_policy('metrics', INTERVAL '30 days');
   ```
   Sesuaikan angka dengan kebutuhan & kapasitas disk.
2. **Backup** — volume Docker BUKAN backup. Jadwalkan `pg_dump` (cron aaPanel)
   ke lokasi offsite + uji restore berkala. Idealnya PITR/WAL archiving.
3. **Keamanan** — DB tidak boleh publik; `DATABASE_PASSWORD` kuat via env/secret
   (bukan di compose/git); batasi firewall aaPanel; `DATABASE_SSL_MODE=true`
   bila backend–DB lewat jaringan.
4. **MIGRATE_ON_START & multi-instance** — OK untuk 1 instance. Bila replika
   >1, jalankan migrasi sekali (job terpisah / advisory lock) agar tidak balapan.
5. **Konversi besar** — `migrate_data => true` pada tabel yang sudah besar =
   rewrite + lock berat sekali jalan. Lakukan di maintenance window, bukan saat
   jam sibuk.
6. **Pin & upgrade** — pin tag image/paket; baca release notes Timescale sebelum
   naik versi; samakan mayor PG dev↔prod.
7. **Tuning & monitoring** — `shared_buffers`, `work_mem`, `max_connections`,
   `POLLER_WORKERS`; pantau ukuran tabel, jumlah chunk, rasio compression, sisa
   disk, dan log `timescaledb: ...` saat start.

## Verifikasi

```sql
-- ekstensi aktif?
SELECT extversion FROM pg_extension WHERE extname = 'timescaledb';

-- metrics sudah hypertable?
SELECT hypertable_name, num_dimensions
FROM timescaledb_information.hypertables
WHERE hypertable_name = 'metrics';

-- policy aktif?
SELECT * FROM timescaledb_information.jobs WHERE proc_name LIKE 'policy%';

-- ukuran & compression
SELECT hypertable_name, pg_size_pretty(hypertable_size(format('%I', hypertable_name)::regclass))
FROM timescaledb_information.hypertables;
```

## Jika `MIGRATE_ON_START=false`

Guard tidak jalan. Jalankan sekali manual (psql/CI):

```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;
SELECT create_hypertable('metrics', 'ts', migrate_data => true, if_not_exists => true);
```

## Catatan

- PK fallback `(id, ts)` sudah memuat kolom waktu, jadi kompatibel dengan
  `create_hypertable` (unique index harus memuat kolom partisi).
- Kode baca (`QueryMetrics`, `LatestMetrics`, grafik traffic) tidak berubah,
  jalan di plain Postgres maupun TimescaleDB.
- Downgrade (Timescale → plain PG) tidak otomatis; restore dari dump.
- Dev pakai Postgres biasa tidak apa-apa; **production sebaiknya TimescaleDB** +
  retention/compression + backup.
