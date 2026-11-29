# Single-container deployment plan

Status: implementation-ready.

## Fakta terverifikasi

- HEAD: `269ca2b feat : udpate graph`; working tree bersih (`git status --porcelain` = 0).
- Commit HEAD memuat 24 file backend + frontend yang sebelumnya staged.
- Backend lolos: `go build ./...`, `go test ./...`.
- Frontend lolos: `npm run build`, `npm run typecheck`, `npm run lint`.
- Belum pas untuk deployment:
  - `deployments/Dockerfile` hanya build/copy backend.
  - `deployments/docker-compose.yml` hanya service `timescaledb` + `server` backend.
  - `.github/workflows/image.yml` build image dari `deployments/Dockerfile`, jadi image CI juga belum berisi frontend.
  - `.dockerignore` mengecualikan `frontend`.
  - `frontend/lib/api.ts` default ke `http://localhost:8080`, salah untuk browser produksi.

## Keputusan

- Satu image, satu proses Go.
- Next.js di-build sebagai static export (`output: "export"`) pada build stage.
- Go menyajikan static assets + SPA fallback dari origin yang sama dengan API.
- Frontend memanggil API relatif `/api/...` di container.
- Tidak menambah service/port/Dockerfile baru.
- Tidak mengubah CORS sekarang; same-origin membuat CORS tidak relevan.
- SSR, route handlers, server actions, auth: out of scope.

## Tasks

1. `frontend/next.config.ts`
   - Tambah `output: "export"`.
   - Pastikan tidak ada `dynamic`/server-only API; kondisi saat ini aman.

2. `frontend/lib/api.ts`
   - Ubah default base URL dari `||` ke `??`:
     `process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080"`.
   - Alasan: build arg kosong harus menghasilkan `baseUrl = ""`, sehingga `fetch("/api/...")` same-origin. Dengan `||`, empty string jatuh ke localhost.

3. `deployments/Dockerfile`
   - Tambah stage `node:22-alpine AS frontend-build`:
     - `WORKDIR /src/frontend`
     - copy `frontend/package.json` + `frontend/package-lock.json`
     - `npm ci`
     - copy source `frontend/` yang tersisa
     - `ARG NEXT_PUBLIC_API_BASE_URL=""`
     - `ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL}`
     - `RUN npm run build`
   - Runtime stage:
     - copy `/src/frontend/out` ke `/app/web`
     - set `ENV WEB_DIR=/app/web`
     - pertahankan copy `/out/zentmonitor` dan `/scripts`.

4. `.dockerignore`
   - Hapus entri `frontend`.
   - Tetap ignore `**/node_modules`, `**/.env`, `**/.env.*`.
   - Tambah ignore `frontend/.next`, `frontend/out`, `frontend/tsconfig.tsbuildinfo` agar artifact lokal tidak masuk context.

5. `backend/config/config.go`
   - Tambah `WebDir string` ke `Config`.
   - Load dari `env("WEB_DIR", "")`.
   - Default kosong = local `go run` tanpa UI tidak berubah.

6. `backend/main.go`
   - Teruskan `cfg.WebDir` ke `controllers.NewRouter(...)`.

7. `backend/controllers/router.go`
   - Ubah signature `NewRouter(s *Server, webDir string)`.
   - Jika `webDir == ""`, jangan mount static handler.
   - Jika tidak kosong, daftarkan `r.NotFound(...)` setelah rute API:
     - path `/api/...` atau `/healthz` yang tidak cocok → JSON 404, jangan di-fallback ke UI.
     - path lain → static file handler.
   - Static handler:
     - terima GET/HEAD;
     - `path.Clean`, tolak traversal;
     - coba file eksak, lalu `path + ".html"`, lalu `path/index.html`;
     - fallback ke `index.html` untuk client-side routes;
     - gunakan `http.FileServer(http.Dir(webDir))` atau `http.ServeFile` dengan header yang aman.

8. `deployments/docker-compose.yml`
   - Tambah `WEB_DIR: /app/web` pada environment service `server`.
   - Tidak tambah service/port baru.

9. `deployments/.env.example`
   - Perjelas komentar bahwa image `SERVER_IMAGE` sudah mencakup backend + frontend.
   - Tidak perlu env `NEXT_PUBLIC_API_BASE_URL` runtime karena nilai di-inline saat build.

10. `README.md`
    - Perbarui klaim “Frontend SPA ... out of scope” dan `frontend/ (planned)`.
    - Dokumentasikan: satu image menyajikan UI di `/`, API di `/api`, healthcheck di `/healthz`.
    - Catat `NEXT_PUBLIC_API_BASE_URL` adalah build-time; kosong = same-origin.
    - Alur produksi tetap: `docker compose pull && up -d`, atau build lokal `up -d --build`.

11. CI
    - Tidak perlu ubah `.github/workflows/image.yml`; `context: .` + `file: deployments/Dockerfile` sudah benar.
    - Setelah merge, push tag `v*` untuk image GHCR yang berisi backend + frontend.

## Failure modes / guardrails

- Jika `NEXT_PUBLIC_API_BASE_URL` diisi URL absolut produksi, browser akan memanggil host itu; hanya lakukan jika memang reverse proxy terpisah. Default container harus kosong.
- Karena nilai `NEXT_PUBLIC_*` di-inline saat build, perubahan API base URL butuh rebuild image.
- Rute API yang typo harus tetap 404 JSON, bukan HTML SPA.
- Jika Next kelak butuh SSR/server actions, bukan static export lagi; kembalikan ke opsi dua container atau standalone server.

## Validation

1. Sebelum Docker:
   - `go build ./... && go test ./...` di `backend/`
   - `npm run typecheck && npm run lint && NEXT_PUBLIC_API_BASE_URL= npm run build` di `frontend/`
   - pastikan `frontend/out/index.html` ada.

2. Docker:
   - `docker compose -f deployments/docker-compose.yml up -d --build`
   - `curl -i localhost:8080/healthz` → 200 JSON.
   - `curl -I localhost:8080/` → 200 HTML.
   - `curl -I localhost:8080/devices` → 200 HTML fallback/export.
   - `curl -i localhost:8080/api/targets` → JSON, bukan HTML.
   - `curl -i localhost:8080/api/nope` → JSON 404.
   - Browser: buka `/`, `/dashboard`, `/devices`, `/graph`; network API tidak boleh menarget `localhost:8080` ketika diakses dari host/browser lain.
   - Log server harus menunjukkan migrasi `00002_interface_allowlist_backfill.sql` terpasang saat `MIGRATE_ON_START=true`.

## Definition of done

Satu image/compose-Up menghasilkan backend API + frontend UI yang keduanya usable di `http://HOST:8080`, tanpa env frontend localhost, tanpa perubahan arsitektur CI, dengan build/test/lint dan smoke test di atas lolos.
