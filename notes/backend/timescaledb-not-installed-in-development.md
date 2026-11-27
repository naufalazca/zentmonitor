# TimescaleDB tidak terpasang di development

## Status

Di mesin development, metrik **tidak** disimpan di hypertable TimescaleDB.
Mereka disimpan di **PostgreSQL biasa** (tabel `metrics`), dan aplikasi tetap
berjalan normal. TimescaleDB hanyalah optimasi time-series, bukan syarat.

## Fakta (dev saat ini)

- PostgreSQL **18.0 Windows**, dijalankan lewat Laragon (`C:/laragon/data/postgresql`).
- `shared_preload_libraries` kosong.
- Tidak ada file `timescaledb` di `.../share/extension`.
- `SELECT * FROM pg_available_extensions WHERE name='timescaledb'` → kosong.
- `SELECT * FROM timescaledb_information.hypertables` → error (ekstensi tidak ada).
- `pg_class.relkind` untuk `metrics` = `r` (tabel biasa), bukan hypertable.

## Kenapa tidak bisa native di sini

TimescaleDB tidak menyediakan build native Windows resmi untuk PostgreSQL
modern. Jadi tidak ada "cukup copy DLL" ke Laragon PG18. Timescale harus
dijalankan di server/container tersendiri (Docker, WSL, atau host Linux).

## Perilaku aplikasi

Ada dua lapis, keduanya kondisional dan aman di Postgres biasa:

1. **Migration** `migrations/00001_init.sql`
   - Jika `timescaledb` tersedia saat migrate → `CREATE EXTENSION` +
     `create_hypertable('metrics','ts')`.
   - Jika tidak → fallback `ALTER TABLE metrics ADD PRIMARY KEY (id, ts)`.

2. **Startup guard** `models/migrate.go` → `ensureTimescale()`
   Dijalankan setiap start setelah `goose up` (selama `MIGRATE_ON_START=true`),
   idempoten:
   - `CREATE EXTENSION IF NOT EXISTS timescaledb` bila server menyediakannya.
   - Jika ekstensi aktif dan `metrics` belum hypertable →
     `create_hypertable('metrics','ts', migrate_data => true, if_not_exists => true)`.
   - Semua kegagalan hanya di-`Warn`, tidak mematikan aplikasi.

Konsekuensi penting: **jika TimescaleDB dipasang belakangan di server**, tabel
`metrics` yang terlanjur dibuat sebagai tabel biasa akan **otomatis dikonversi
jadi hypertable** saat aplikasi start berikutnya (data ikut dimigrasikan karena
`migrate_data => true`). Tidak perlu migration manual atau recreate.

Log yang muncul:
- Ada Timescale: `timescaledb: metrics hypertable ready`
- Postgres biasa: `timescaledb: not installed, using plain postgres (fallback table)`

## Mengaktifkan di server (contoh Docker)

Jalankan TimescaleDB (image sudah memuat ekstensi + preload), terpisah dari PG
dev. Contoh memakai port host `5433` agar tidak bentrok dengan PG lokal 5432:

```bash
docker run -d --name zent-timescale \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=zentmonitor \
  -p 5433:5432 \
  -v zent_timescale:/var/lib/postgresql/data \
  timescale/timescaledb:latest-pg17
```

Arahkan aplikasi ke instance itu (config memakai env individual, bukan URL):

```env
DATABASE_HOST=127.0.0.1
DATABASE_PORT=5433
DATABASE_USERNAME=postgres
DATABASE_PASSWORD=postgres
DATABASE_NAME=zentmonitor
DATABASE_SSL_MODE=false
MIGRATE_ON_START=true
```

Saat pertama start, aplikasi otomatis: `CREATE EXTENSION` → `create_hypertable`.
`MIGRATE_ON_START=true` wajib agar guard `ensureTimescale` ikut jalan.

> Pindah data dari PG dev (plain) ke instance Timescale: dump/restore dulu
> (`pg_dump`/`pg_restore`), lalu biarkan aplikasi mengonversi ke hypertable saat
> start. Atau biarkan target di-poll ulang pada instance baru.

## Verifikasi

```sql
-- ekstensi aktif?
SELECT extversion FROM pg_extension WHERE extname = 'timescaledb';

-- metrics sudah hypertable?
SELECT hypertable_name, num_dimensions
FROM timescaledb_information.hypertables
WHERE hypertable_name = 'metrics';
```

## Jika `MIGRATE_ON_START=false`

Guard tidak jalan. Jalankan sekali secara manual (mis. lewat psql/CI):

```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;
SELECT create_hypertable('metrics', 'ts', migrate_data => true, if_not_exists => true);
```

## Catatan

- PK fallback `(id, ts)` sudah memuat kolom waktu, jadi kompatibel dengan
  `create_hypertable` (syarat: unique index harus memuat kolom partisi).
- Kode baca (`QueryMetrics`, `LatestMetrics`, grafik traffic) tidak berubah dan
  bekerja sama di plain Postgres maupun TimescaleDB.
- Downgrade (Timescale → plain PG) tidak didukung otomatis; restore dari dump
  bila perlu kembali ke PG biasa.
