-- +goose Up
-- NetFlow usage per destination Autonomous System. The listener resolves each
-- flow's destination IP with the local IPinfo MMDB and sums into one bucket per
-- (minute, exporter, AS), so storage and queries scale with AS count instead of
-- 5-tuple count. Private/unmapped destinations get the sentinel ASNs
-- "PRIVATE" and "UNKNOWN".
CREATE TABLE flow_as_aggregates (
    bucket      timestamptz NOT NULL,
    exporter    inet NOT NULL,
    dst_asn     text NOT NULL,
    dst_as_name text NOT NULL DEFAULT '',
    dst_country text NOT NULL DEFAULT '',
    bytes       bigint NOT NULL DEFAULT 0,
    packets     bigint NOT NULL DEFAULT 0,
    flows       bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, exporter, dst_asn)
);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM create_hypertable('flow_as_aggregates', 'bucket', if_not_exists => true);
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE IF EXISTS flow_as_aggregates;
