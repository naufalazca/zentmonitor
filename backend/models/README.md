# models

pgx data-access layer: DB pool, query structs, migration runner (`Migrate`),
TimescaleDB hypertable + continuous aggregates, availability/cadence math.

Owns all SQL; migrations live in `migrations/` (embedded, goose).
