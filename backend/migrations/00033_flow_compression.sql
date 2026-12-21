-- +goose Up
-- Timescale native compression for old flow buckets. Plain Postgres (local dev)
-- skips this block; only production's TimescaleDB compresses chunks.
-- segmentby = exporter/direction/asn keeps per-AS queries usable while
-- compressed; bucket (and ip) are ordered inside each segment.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        ALTER TABLE flow_as_aggregates SET (
            timescaledb.compress,
            timescaledb.compress_segmentby = 'exporter, direction, asn',
            timescaledb.compress_orderby = 'bucket'
        );
        PERFORM add_compression_policy(
            'flow_as_aggregates', INTERVAL '1 day', if_not_exists => true
        );

        ALTER TABLE flow_ip_aggregates SET (
            timescaledb.compress,
            timescaledb.compress_segmentby = 'exporter, direction, asn',
            timescaledb.compress_orderby = 'bucket, ip'
        );
        PERFORM add_compression_policy(
            'flow_ip_aggregates', INTERVAL '1 day', if_not_exists => true
        );
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM remove_compression_policy('flow_as_aggregates', if_exists => true);
        PERFORM remove_compression_policy('flow_ip_aggregates', if_exists => true);
        ALTER TABLE flow_as_aggregates SET (timescaledb.compress = false);
        ALTER TABLE flow_ip_aggregates SET (timescaledb.compress = false);
    END IF;
END
$$;
-- +goose StatementEnd
