-- +goose Up
-- Direction split: flows are now attributed to the remote AS with a direction
-- relative to the local network (download = remote -> local, upload = local ->
-- remote). Old rows aggregated only the packet's destination IP and cannot be
-- reclassified, so the table is recreated empty.
DROP TABLE IF EXISTS flow_as_aggregates;

CREATE TABLE flow_as_aggregates (
    bucket      timestamptz NOT NULL,
    exporter    inet NOT NULL,
    direction   text NOT NULL CHECK (direction IN ('download', 'upload')),
    asn         text NOT NULL,
    as_name     text NOT NULL DEFAULT '',
    country     text NOT NULL DEFAULT '',
    bytes       bigint NOT NULL DEFAULT 0,
    packets     bigint NOT NULL DEFAULT 0,
    flows       bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, exporter, direction, asn)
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
