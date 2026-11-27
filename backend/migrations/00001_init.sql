-- +goose Up
-- Targets: what the poller monitors. kind is one of icmp/snmp/script.
CREATE TABLE targets (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name             text NOT NULL,
    kind             text NOT NULL CHECK (kind IN ('icmp', 'snmp', 'script')),
    config           jsonb NOT NULL DEFAULT '{}',
    interval_seconds int NOT NULL DEFAULT 60,
    timeout_seconds  int NOT NULL DEFAULT 10,
    enabled          boolean NOT NULL DEFAULT true,
    created_at       timestamptz NOT NULL DEFAULT now()
);

-- Metrics: generic single-schema rows from every collector.
CREATE TABLE metrics (
    id        bigint GENERATED ALWAYS AS IDENTITY,
    target_id uuid NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    metric    text NOT NULL,
    value     double precision NOT NULL,
    labels    jsonb NOT NULL DEFAULT '{}',
    ts        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX metrics_target_metric_ts_idx ON metrics (target_id, metric, ts DESC);

-- Optional TimescaleDB hypertable. Skipped silently on plain Postgres so the
-- same migration runs against stock PG (dev) and timescale/timescaledb (prod).
-- StatementBegin/End keep goose from splitting the internal semicolons.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
        CREATE EXTENSION IF NOT EXISTS timescaledb;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM create_hypertable('metrics', 'ts', if_not_exists => true);
    ELSE
        ALTER TABLE metrics ADD PRIMARY KEY (id, ts);
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE IF EXISTS metrics;
DROP TABLE IF EXISTS targets;
