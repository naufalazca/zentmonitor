# services

Business logic between controllers and models: targets, metrics, incidents,
users, auth, discovery, OLT credentials, vendors, page layouts, problems,
GeoIP, R2 storage.

`pdf/` holds document rendering (brand header, incident RFO report, traffic
report) with its tests, kept out of HTTP handlers.

Layering: `controllers` → `services` → `models` → Postgres.

See `../../ARCHITECTURE.md` for conventions.
