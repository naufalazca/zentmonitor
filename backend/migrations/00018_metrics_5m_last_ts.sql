-- +goose Up
-- Rebuild metrics_5m so it can serve the API byte-identically.
--
-- Two changes against 00016:
--
-- 1. `last_ts`. The API's point query returns `max(ts)` per requested bucket,
--    not the bucket label, so the graph is drawn at the real sample time. A
--    continuous aggregate only knows `bucket`; without `max(ts)` every point
--    would slide to the bucket boundary (up to 300 s) and the plotted line would
--    move. Storing `last_ts = max(ts)` per bucket makes max(last_ts) over the
--    requested bucket reproduce the raw value exactly.
--
-- 2. No metric exclusion. Points for ifInErrors/ifOutErrors are the cumulative
--    last sample, which a cagg reproduces fine; only their *stats* need a
--    per-sample lag() rate. So the view carries every metric and the RAW branch
--    is chosen per caller (stats only), not baked into the schema.
--
-- 3. Realtime (`materialized_only = false`). The view reads raw for the window it
--    has not materialized yet, so the tail is never missing and the router needs
--    only one query shape instead of a cagg read plus a raw merge.
--
-- Recreating the view drops its policies, so both are re-added here.
-- Down is a no-op: view definitions are not safely reversible while the query
-- router may already be reading them; the router's env flag is the rollback lever.
-- +goose StatementBegin
DO $$
DECLARE
    mat_id int;
    jid    int;
BEGIN
    IF to_regclass('timescaledb_information.continuous_aggregates') IS NULL THEN
        RAISE NOTICE 'timescaledb not available, skip metrics_5m rebuild';
        RETURN;
    END IF;

    IF to_regclass('public.metrics_5m') IS NOT NULL THEN
        EXECUTE 'DROP MATERIALIZED VIEW metrics_5m';
        RAISE NOTICE 'dropped old metrics_5m';
    END IF;

    EXECUTE $ddl$
CREATE MATERIALIZED VIEW metrics_5m
WITH (timescaledb.continuous) AS
SELECT
    time_bucket(INTERVAL '5 minutes', ts) AS bucket,
    target_id,
    metric,
    CASE
        WHEN labels ? 'ifIndex' THEN labels->>'ifIndex'
        WHEN labels ? 'pon_id' THEN (labels->>'pon_id') || '|' || COALESCE(labels->>'onu_id','') || '|' || metric
        WHEN labels ? 'name' THEN labels->>'name'
        ELSE ''
    END AS series_id,
    (array_agg(value       ORDER BY ts DESC))[1] AS last_v,
    (array_agg(labels::text ORDER BY ts DESC))[1] AS labels_txt,
    max(ts)    AS last_ts,
    count(*)   AS n,
    sum(value) AS sum_v,
    min(value) AS min_v,
    max(value) AS max_v
FROM metrics
GROUP BY bucket, target_id, metric, series_id
WITH NO DATA
$ddl$;

    EXECUTE 'ALTER MATERIALIZED VIEW metrics_5m SET (timescaledb.chunk_interval = ''7 days'')';
    -- Realtime: the view is transparently UNIONed with raw for the window that is
    -- not materialized yet. Without this the newest ~10-20 minutes are missing
    -- from every cagg read and the caller would need a second query against raw
    -- plus a merge — measured cagg lag 20m35s behind now. With it, one relation
    -- answers the whole range and the router stays a single query.
    EXECUTE 'ALTER MATERIALIZED VIEW metrics_5m SET (timescaledb.materialized_only = false)';
    EXECUTE 'ALTER MATERIALIZED VIEW metrics_5m SET (
        timescaledb.compress,
        timescaledb.compress_segmentby = ''target_id,metric,series_id'',
        timescaledb.compress_orderby = ''bucket DESC'')';

    SELECT h.id INTO mat_id
      FROM timescaledb_information.continuous_aggregates ca
      JOIN _timescaledb_catalog.hypertable h
        ON h.table_name = ca.materialization_hypertable_name
     WHERE ca.view_name = 'metrics_5m';

    IF mat_id IS NULL THEN
        RAISE NOTICE 'metrics_5m materialization hypertable not found, skip policies';
        RETURN;
    END IF;

    PERFORM add_continuous_aggregate_policy('metrics_5m',
        start_offset      => INTERVAL '1 day',
        end_offset        => INTERVAL '10 minutes',
        schedule_interval => INTERVAL '10 minutes',
        if_not_exists     => true);
    PERFORM add_compression_policy('metrics_5m', INTERVAL '3 days', if_not_exists => true);

    RAISE NOTICE 'metrics_5m rebuilt (last_ts, all metrics, 5m buckets, 7d chunks) with policies';
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    RAISE NOTICE 'metrics_5m rebuild is not reversed; set METRICS_CAGG_MIN_SPAN empty to route every range to raw';
END
$$;
-- +goose StatementEnd
