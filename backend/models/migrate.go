package models

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"zentmonitor/migrations"
)

func Migrate(pool *pgxpool.Pool) error {
	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()

	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	if err := goose.Up(db, "."); err != nil {
		return fmt.Errorf("goose up: %w", err)
	}
	ensureTimescale(pool)
	return nil
}

// ensureTimescale enables TimescaleDB and converts metrics into a hypertable
// when the server ships the extension. It runs on every startup (idempotent) so
// a table created by the plain-Postgres migration is upgraded automatically once
// TimescaleDB becomes available. Failures are logged, never fatal: the app must
// keep running on stock Postgres.
func ensureTimescale(pool *pgxpool.Pool) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if _, err := pool.Exec(ctx, `
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
        CREATE EXTENSION IF NOT EXISTS timescaledb;
    END IF;
END
$$;`); err != nil {
		slog.Warn("timescaledb: extension not enabled, staying on plain postgres", "err", err)
		return
	}

	var hasTimescale bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')`).Scan(&hasTimescale); err != nil {
		slog.Warn("timescaledb: state check failed", "err", err)
		return
	}
	if !hasTimescale {
		slog.Info("timescaledb: not installed, using plain postgres (fallback table)")
		return
	}

	// Nested IF so the hypertable view is only referenced when the extension is
	// actually installed (the view does not exist on stock Postgres).
	if _, err := pool.Exec(ctx, `
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        IF NOT EXISTS (
            SELECT 1 FROM timescaledb_information.hypertables
            WHERE hypertable_name = 'metrics'
        ) THEN
            PERFORM create_hypertable('metrics', 'ts', migrate_data => true, if_not_exists => true);
        END IF;
    END IF;
END
$$;`); err != nil {
		slog.Warn("timescaledb: hypertable conversion skipped", "err", err)
		return
	}

	slog.Info("timescaledb: metrics hypertable ready")
}
