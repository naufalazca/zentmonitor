-- +goose Up
-- Metrics is the history table and is never trimmed (monitoring data must be
-- kept), so the storage layout has to be cheap per row. Two changes:
--   1. 1-day chunks: the default 7-day chunk is a single multi-GB chunk, which
--      makes compression/retention granularity useless and index bloat worse.
--   2. Native compression with segmentby target_id,metric: rows of one series
--      compress together, typical 8-15x on this kind of data. Reads stay
--      transparent; INSERT and DELETE keep working (verified against a
--      compressed chunk in production: insert ok, bulk delete ok).
-- Guarded so a plain-Postgres fallback (no extension / no hypertable) is a no-op
-- instead of a failed migration.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')
       AND EXISTS (
            SELECT 1 FROM timescaledb_information.hypertables
            WHERE hypertable_name = 'metrics'
       ) THEN
        PERFORM set_chunk_time_interval('metrics', INTERVAL '1 day');
        EXECUTE 'ALTER TABLE metrics SET ('
             || 'timescaledb.compress, '
             || 'timescaledb.compress_segmentby = ''target_id,metric'', '
             || 'timescaledb.compress_orderby = ''ts DESC'')';
        PERFORM add_compression_policy('metrics', INTERVAL '7 days', if_not_exists => true);
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM remove_compression_policy('metrics', if_exists => true);
        IF EXISTS (SELECT 1 FROM timescaledb_information.hypertables
                   WHERE hypertable_name = 'metrics') THEN
            ALTER TABLE metrics SET (timescaledb.compress = false);
            PERFORM set_chunk_time_interval('metrics', INTERVAL '7 days');
        END IF;
    END IF;
END
$$;
-- +goose StatementEnd
