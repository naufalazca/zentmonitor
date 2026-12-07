-- +goose Up
-- Continuous aggregate: 5-minute buckets per series identity.
--
-- Why: /api/metrics plans against raw `metrics`, so cost scales with rows in the
-- window (measured on UPSTREAM: 1d 1.2s, 3d 3.9s, 7d 8.0s, 30d 7.9s). A 5m
-- bucket holds ~1/5 of the rows, and 5m is already the floor the API auto-picks
-- for any range over 6h (autoBucketFor), so nothing is lost where it matters.
--
-- Grouping key is the series *identity*, not `labels` jsonb — same reason as
-- QueryMetrics in models/metrics.go: jsonb has no index-usable ordering, so a
-- jsonb group key makes Postgres compare JSON for every row. The labels payload
-- is carried as the newest sample's text form; the router casts it back to jsonb.
--
-- value semantics MUST match buildMetricsQuery: one point per bucket carrying the
-- LAST sample in that bucket, not an average. Hence last_v from array_agg(ORDER BY
-- ts DESC)[1] (verified accepted by a continuous aggregate, TSDB 2.32.1).
-- n/sum_v/min_v/max_v exist so QueryStats can be answered exactly from cagg:
-- avg = sum_v/n, min = min(min_v), max = max(max_v), count = sum(n).
--
-- ifInErrors / ifOutErrors are excluded on purpose: they are cumulative counters
-- whose plotted value is a per-sample lag() delta, which a continuous aggregate
-- cannot express. They stay on raw for every range. Not a TODO.
--
-- This migration only creates the view. No refresh/compression policy and no
-- query router yet: those come after equivalence is proven point-by-point
-- against raw. WITH NO DATA keeps the cost at zero until something asks.
-- +goose StatementBegin
DO $$
BEGIN
    IF to_regclass('timescaledb_information.continuous_aggregates') IS NULL THEN
        RAISE NOTICE 'timescaledb not available, skip metrics_5m cagg';
        RETURN;
    END IF;

    IF to_regclass('public.metrics') IS NULL THEN
        RAISE NOTICE 'metrics table missing, skip metrics_5m cagg';
        RETURN;
    END IF;

    IF to_regclass('public.metrics_5m') IS NOT NULL THEN
        RAISE NOTICE 'metrics_5m already exists, skip';
        RETURN;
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
    (array_agg(value  ORDER BY ts DESC))[1] AS last_v,
    (array_agg(labels::text ORDER BY ts DESC))[1] AS labels_txt,
    count(*)   AS n,
    sum(value) AS sum_v,
    min(value) AS min_v,
    max(value) AS max_v
FROM metrics
WHERE metric NOT IN ('ifInErrors','ifOutErrors')
GROUP BY bucket, target_id, metric, series_id
WITH NO DATA
$ddl$;

    -- Raw chunks are 1 day wide; 7-day materialization chunks keep the cagg from
    -- producing 7x the chunk count of its source for the same coverage.
    EXECUTE 'ALTER MATERIALIZED VIEW metrics_5m SET (timescaledb.chunk_interval = ''7 days'')';
    RAISE NOTICE 'metrics_5m created (5m buckets, 7d chunks, unpopulated)';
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
    EXECUTE 'DROP MATERIALIZED VIEW metrics_5m';
END
$$;
-- +goose StatementEnd
