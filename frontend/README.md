# Frontend

Next.js (App Router) monitoring dashboard. Client modules are under `components/features/` (feature-scoped) and `components/ui/` (shared primitives). Routing lives in `app/`.

See `../ARCHITECTURE.md` for system architecture.

## Structure

- `app/` — Next.js App Router pages and route handlers
- `components/` — React components (`features/`, `ui/`, `layout/`)
- `lib/` — API clients, datetime helpers, utilities
- `hooks/` — shared React hooks (e.g. `use-session`)
- `scripts/` — one-off checks and utilities
