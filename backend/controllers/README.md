# controllers

chi router + HTTP handlers, flat, one file per domain. `router.go`
(`NewRouter`) registers all `/api` routes, RBAC (`RequireRole`), JWT auth,
rate limiting, CORS, static fallback. PDF handlers (`incident_pdf.go`,
`traffic_pdf.go`) live here; PDF rendering lives in `services/pdf/`.

Layering: `controllers` → `services` → `models` → Postgres.

See `../../ARCHITECTURE.md` for conventions.
