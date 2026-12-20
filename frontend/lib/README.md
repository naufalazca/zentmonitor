# lib

- `api/` — API client split by domain (auth, targets, incidents, metrics, availability, problems, settings, …). `api/index.ts` re-exports everything; import from `@/lib/api`.
- `incidents.ts` — client-side incident detection helpers.
- `datetime.ts` — local datetime input helpers.
- `utils.ts` — shared `cn` classname helper.

See `../../ARCHITECTURE.md` for system architecture.
