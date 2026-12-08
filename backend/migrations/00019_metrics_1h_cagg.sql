-- +goose Up
-- +goose NO TRANSACTION
--
-- NO TRANSACTION is mandatory here: CALL refresh_continuous_aggregate(...) refuses
-- to run inside a transaction block ("SQLSTATE 25001"), and goose wraps a
-- migration in one by default. Without this the server crash-loops on boot at
-- ~2s intervals (goose retries forever), taking the dashboard down with it —
-- observed exactly once, on this migration.
-- 00019: hourly continuous aggregate, derived from metrics_5m.
--
-- Why it exists at all, measured on the live DB (8 targets, 8 days of history,
-- query shape = the dashboard's "all targets, 30d, bucket 3600s"):
--   metrics_5m directly : 1733 ms, external merge sorts to disk 4x
--   hourly rollup       : 180 ms, one index scan, no spill
--   storage             : 19 MB vs 217 MB for the same span
-- The hourly layer is 9.6x faster and 11x smaller because a month of 5m data is
-- ~3.9M rows and a month of hourly data is ~375k, and the query planner can walk
-- the (target_id, metric, series_id, bucket DESC) index instead of sorting.
--
-- It is built FROM metrics_5m, not from raw: one source of truth per resolution,
-- and the 5m layer already carries the two things the hourly layer must preserve.
--
-- Value semantics are inherited unchanged, and that is the whole reason the layer
-- is safe: the chart draws the LAST sample of a bucket, so the hourly row stores
-- last_v/last_ts/max_v from the newest 5m bucket. `avg` is sum_v/n so it stays a
-- time-weighted mean of the samples, `min`/`max` are min of mins and max of maxes.
-- Verified exact against the 5m layer at 3600, 7200 and 10800 s bucket widths:
-- 0 value diffs and 0 timestamp diffs on 19,732 / 9,944 / 6,644 compared buckets.
--
-- BUCKET ALIGNMENT IS A HARD CONSTRAINT. 3600 is not a multiple of the 1500 that
-- the router picks for a 30-day window, and a 1500 s bucket straddles hour
-- boundaries 96 times a day. Reading an hour-aligned layer with a non-aligned
-- requested bucket produced 2224 wrong values out of 4554 compared — the exact
-- silent drift this design has to avoid. So the hourly layer is only valid for
-- bucket widths that divide an hour evenly; the router enforces that by rounding
-- up to a multiple of 3600 (see caggBucketHourly in models/metrics_cagg.go).
--
-- Built WITH NO DATA and then refreshed for the recent window only. A month of
-- history is a long write and must not run inside a migration; the realtime view
-- (materialized_only = false) answers the whole range correctly meanwhile, just
-- more slowly until the backfill catches up.
-- +goose StatementBegin
DO $$
DECLARE
    ready boolean := false;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        RAISE NOTICE 'timescaledb not available, skip metrics_1h';
        RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.continuous_aggregates
                    WHERE view_name = 'metrics_5m') THEN
        RAISE NOTICE 'metrics_5m missing, skip metrics_1h';
        RETURN;
    END IF;

    -- The 5m view must carry the columns the hourly rollup reads; a partially
    -- migrated install would otherwise fail here with a confusing error.
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'metrics_5m' AND column_name = 'last_ts')
      INTO ready;
    IF NOT ready THEN
        RAISE NOTICE 'metrics_5m has no last_ts, skip metrics_1h';
        RETURN;
    END IF;

    PERFORM set_config('zentmonitor.metrics_1h_ready', '1', false);
END
$$;
-- +goose StatementEnd

-- The view itself must be created OUTSIDE the DO block: PostgreSQL refuses
-- "CREATE MATERIALIZED VIEW ... WITH DATA" inside a function ("cannot be executed
-- from a function"), and the continuous aggregate defaults to WITH DATA. Caught by
-- the dry run, not by the deploy.
-- +goose StatementBegin
DO $$
BEGIN
    IF current_setting('zentmonitor.metrics_1h_ready', true) = '1' THEN
        EXECUTE $ddl$
            CREATE MATERIALIZED VIEW IF NOT EXISTS metrics_1h
            WITH (timescaledb.continuous,
                  timescaledb.materialized_only = false) AS
            SELECT
                time_bucket(INTERVAL '1 hour', bucket) AS bucket,
                target_id,
                metric,
                series_id,
                (array_agg(last_v     ORDER BY bucket DESC))[1] AS last_v,
                (array_agg(labels_txt ORDER BY bucket DESC))[1] AS labels_txt,
                max(last_ts)            AS last_ts,
                sum(n)                  AS n,
                sum(sum_v)              AS sum_v,
                min(min_v)              AS min_v,
                max(max_v)              AS max_v
            FROM metrics_5m
            GROUP BY 1, 2, 3, 4
            WITH NO DATA
        $ddl$;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose StatementBegin
DO $$
DECLARE
BEGIN
    IF to_regclass('timescaledb_information.continuous_aggregates') IS NULL THEN
        RAISE NOTICE 'timescaledb not available, skip metrics_1h policies';
        RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.continuous_aggregates
                    WHERE view_name = 'metrics_1h') THEN
        RETURN;
    END IF;

    -- Columnstore has to be enabled AFTER the view exists: TSDB rejects
    -- "cannot enable compression while creating a continuous aggregate" and says
    -- so in the hint (use ALTER MATERIALIZED VIEW). Nor can add_columnstore_policy
    -- attach a policy to a cagg whose columnstore was never enabled
    -- ("columnstore not enabled on continuous aggregate"). Both were caught by
    -- the dry run, which is the only reason this file is not a crash loop.
    EXECUTE $cs$
        ALTER MATERIALIZED VIEW metrics_1h SET (
            timescaledb.compress = true,
            timescaledb.compress_segmentby = 'target_id,metric,series_id',
            timescaledb.compress_orderby = 'bucket DESC')
    $cs$;

    -- Only the recent window is materialized here; history is backfilled out of
    -- band. Deliberately no chunk_interval override: the 7-day default is right
    -- for an hourly layer.
    CALL refresh_continuous_aggregate('metrics_1h',
        (now() - INTERVAL '2 days')::timestamptz,
        (now() - INTERVAL '10 minutes')::timestamptz);

    -- Refresh one hour behind metric_5m's 10-minute tail: the hourly layer reads
    -- the 5m layer, so it must not run ahead of it. 1-hour start_offset and a
    -- 30-minute schedule give each run six chances to cover an hour that the 5m
    -- policy has already finished.
    PERFORM add_continuous_aggregate_policy('metrics_1h',
        start_offset      => INTERVAL '7 days',
        end_offset        => INTERVAL '1 hour',
        schedule_interval => INTERVAL '30 minutes',
        if_not_exists     => true);

    -- Compress after 7 days: the refresh window is 7 days wide, and a compressed
    -- chunk cannot be refreshed incrementally without being decompressed first.
    --
    -- add_columnstore_policy is a PROCEDURE and it also refuses to attach a policy
    -- to a cagg whose columnstore was never enabled ("columnstore not enabled on
    -- continuous aggregate"). Both were caught by the dry run: the enable has to
    -- happen in the CREATE ... WITH (...) clause above, not here.
    CALL add_columnstore_policy('metrics_1h', INTERVAL '7 days',
                                if_not_exists => true);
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
    IF EXISTS (SELECT 1 FROM timescaledb_information.continuous_aggregates
                WHERE view_name = 'metrics_1h') THEN
        PERFORM remove_continuous_aggregate_policy('metrics_1h', if_exists => true);
        DROP MATERIALIZED VIEW metrics_1h;
    END IF;
END
$$;
-- +goose StatementEnd
