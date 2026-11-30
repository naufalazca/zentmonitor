-- +goose Up
-- Metrics is the history table and is never trimmed (monitoring data must be
-- kept), so the storage layout has to be cheap per row. Two changes:
--   1. 1-day chunks: the default 7-day chunk is a single multi-GB chunk, which
--      makes compression/retention granularity useless and index bloat worse.
--   2. Native compression with segmentby target_id,metric: rows of one series
--      compress together, typical 8-15x on this kind of data. Reads stay
--      transparent; INSERT and DELETE keep working (verified against a
--      compressed chunk in production: insert ok, bulk delete ok).
-- Idempotent + guarded: a plain-Postgres fallback (no extension / no
-- hypertable) is a no-op. Nothing references timescaledb_information
-- statically, because plpgsql resolves that view at execution time and would
-- fail with 42P01 when the extension (or the view) is absent.
-- +goose StatementBegin
DO $$
DECLARE
    is_hyper bool;
BEGIN
    IF to_regclass('timescaledb_information.hypertables') IS NULL THEN
        RAISE NOTICE 'timescaledb not available, skip metrics storage tuning';
        RETURN;
    END IF;

    EXECUTE 'SELECT EXISTS (SELECT 1 FROM timescaledb_information.hypertables '
         || 'WHERE hypertable_name = ''metrics'')'
        INTO is_hyper;
    IF NOT is_hyper THEN
        RAISE NOTICE 'metrics is not a hypertable, skip metrics storage tuning';
        RETURN;
    END IF;

    PERFORM set_chunk_time_interval('metrics', INTERVAL '1 day');
    EXECUTE 'ALTER TABLE metrics SET ('
         || 'timescaledb.compress, '
         || 'timescaledb.compress_segmentby = ''target_id,metric'', '
         || 'timescaledb.compress_orderby = ''ts DESC'')';
    PERFORM add_compression_policy('metrics', INTERVAL '7 days', if_not_exists => true);
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
DECLARE
    is_hyper bool;
BEGIN
    IF to_regclass('timescaledb_information.hypertables') IS NULL THEN
        RETURN;
    END IF;

    EXECUTE 'SELECT EXISTS (SELECT 1 FROM timescaledb_information.hypertables '
         || 'WHERE hypertable_name = ''metrics'')'
        INTO is_hyper;
    IF NOT is_hyper THEN
        RETURN;
    END IF;

    PERFORM remove_compression_policy('metrics', if_exists => true);
    EXECUTE 'ALTER TABLE metrics SET (timescaledb.compress = false)';
    PERFORM set_chunk_time_interval('metrics', INTERVAL '7 days');
END
$$;
-- +goose StatementEnd
