-- +goose Up
-- Per-remote-IP breakdown of each AS bucket so the UI can list the busiest
-- destination IPs inside an AS. Same minute buckets as flow_as_aggregates,
-- keyed by (bucket, exporter, direction, asn, ip).
CREATE TABLE flow_ip_aggregates (
    bucket      timestamptz NOT NULL,
    exporter    inet NOT NULL,
    direction   text NOT NULL CHECK (direction IN ('download', 'upload')),
    asn         text NOT NULL,
    ip          inet NOT NULL,
    bytes       bigint NOT NULL DEFAULT 0,
    packets     bigint NOT NULL DEFAULT 0,
    flows       bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, exporter, direction, asn, ip)
);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM create_hypertable('flow_ip_aggregates', 'bucket', if_not_exists => true);
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE IF EXISTS flow_ip_aggregates;
