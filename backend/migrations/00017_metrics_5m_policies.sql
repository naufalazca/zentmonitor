-- +goose Up
-- Refresh + compression policy for metrics_5m.
--
-- Refresh: start_offset 1 day, end_offset 10 minutes, every 10 minutes.
--   - end_offset (10 min) must stay wider than the worst write lag. targets poll
--     on a 300 s default interval (00013_default_interval_300) and the poller
--     retries once, so 10 min = 2 poll cycles. A sample written later than this
--     never enters the cagg and the cagg silently disagrees with raw.
--   - start_offset (1 day) is the window each run re-scans. It is not a cost:
--     fully materialized buckets are skipped, so steady state measured 1.3-5 ms
--     per run. The 1-day width only matters when a run was missed.
--   - 10-minute schedule against a 5-minute bucket means at most one bucket is
--     ever re-refreshed, and the newest ~2 buckets stay unmaterialized (cagg lag
--     measured 8m42s behind now). That tail is expected: readers that end at
--     "now" must still touch raw for the last couple of buckets.
--
-- Compression: 3 days. A compressed chunk cannot take an incremental refresh
-- without being decompressed first, so compress_after must sit well outside the
-- refresh window. With 7-day materialization chunks (set in 00016) a chunk is
-- only eligible once its END is 3 days old, so live data is never compressed
-- underneath the policy. Measured on the first chunk: 68 MB -> 4.9 MB total
-- (344,980 rows, segmentby target_id/metric/series_id, orderby bucket DESC),
-- and the compressed chunk still answers the exact same last_v/n values.
--
-- Inside a DO block a bare `config` in `alter_job(config => ...)` is not a column
-- reference (no FROM clause in that statement) — it must be read into a variable
-- first or the whole migration fails with `column "config" does not exist` and the
-- server crash-loops on startup.
--
-- The jobs view names the field `mat_hypertable_id`, not `hypertable_id`, and
-- `timescaledb_information.continuous_aggregates` does not expose an id column at
-- all — lookup goes through `materialization_hypertable_name` into the catalog.
--
-- Guarded like the rest: plain Postgres and a missing cagg are no-ops.
-- +goose StatementBegin
DO $$
DECLARE
    mat_id int;
    jid    int;
    cfg    jsonb;
BEGIN
    IF to_regclass('timescaledb_information.continuous_aggregates') IS NULL THEN
        RAISE NOTICE 'timescaledb not available, skip metrics_5m policies';
        RETURN;
    END IF;

    IF to_regclass('public.metrics_5m') IS NULL THEN
        RAISE NOTICE 'metrics_5m missing, skip policies';
        RETURN;
    END IF;

    SELECT h.id INTO mat_id
      FROM timescaledb_information.continuous_aggregates ca
      JOIN _timescaledb_catalog.hypertable h
        ON h.table_name = ca.materialization_hypertable_name
     WHERE ca.view_name = 'metrics_5m';

    IF mat_id IS NULL THEN
        RAISE NOTICE 'metrics_5m materialization hypertable not found, skip policies';
        RETURN;
    END IF;

    -- Columnstore settings first: the compression policy is a no-op without them.
    EXECUTE 'ALTER MATERIALIZED VIEW metrics_5m SET (
        timescaledb.compress,
        timescaledb.compress_segmentby = ''target_id,metric,series_id'',
        timescaledb.compress_orderby = ''bucket DESC'')';

    SELECT job_id, config INTO jid, cfg
      FROM timescaledb_information.jobs
     WHERE application_name LIKE 'Refresh Continuous Aggregate Policy%'
       AND (config->>'mat_hypertable_id')::int = mat_id;

    IF jid IS NULL THEN
        PERFORM add_continuous_aggregate_policy('metrics_5m',
            start_offset      => INTERVAL '1 day',
            end_offset        => INTERVAL '10 minutes',
            schedule_interval => INTERVAL '10 minutes',
            if_not_exists     => true);
        RAISE NOTICE 'metrics_5m refresh policy added (1 day / 10 min offset / 10 min)';
    ELSE
        PERFORM alter_job(jid,
            schedule_interval => INTERVAL '10 minutes',
            config => cfg || jsonb_build_object(
                'start_offset', '1 day',
                'end_offset',   '10 minutes'));
        RAISE NOTICE 'metrics_5m refresh policy updated (job %)', jid;
    END IF;

    SELECT job_id, config INTO jid, cfg
      FROM timescaledb_information.jobs
     WHERE application_name LIKE 'Columnstore Policy%'
       AND (config->>'hypertable_id')::int = mat_id;

    IF jid IS NULL THEN
        PERFORM add_compression_policy('metrics_5m', INTERVAL '3 days', if_not_exists => true);
        RAISE NOTICE 'metrics_5m compression policy added (3 days)';
    ELSE
        PERFORM alter_job(jid,
            config => jsonb_set(cfg, '{compress_after}', '"3 days"'::jsonb, true));
        RAISE NOTICE 'metrics_5m compression policy set to 3 days (job %)', jid;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF to_regclass('timescaledb_information.continuous_aggregates') IS NULL THEN
        RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.continuous_aggregates
                    WHERE view_name = 'metrics_5m') THEN
        RETURN;
    END IF;

    PERFORM remove_continuous_aggregate_policy('metrics_5m', if_exists => true);
    PERFORM remove_compression_policy('metrics_5m', if_exists => true);
END
$$;
-- +goose StatementEnd
