-- +goose Up
-- NetFlow/IPFIX aggregates: one row per (minute, exporter, 5-tuple), summed
-- in memory by the listener and flushed every 30s. Raw flow records are never
-- stored; only these per-minute buckets are, so storage stays bounded by the
-- number of distinct flows per minute rather than by packet rate.
CREATE TABLE flow_aggregates (
    bucket    timestamptz NOT NULL,
    exporter  inet NOT NULL,
    src_addr  inet NOT NULL,
    dst_addr  inet NOT NULL,
    proto     smallint NOT NULL,
    src_port  integer NOT NULL,
    dst_port  integer NOT NULL,
    bytes     bigint NOT NULL DEFAULT 0,
    packets   bigint NOT NULL DEFAULT 0,
    flows     bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, exporter, src_addr, dst_addr, proto, src_port, dst_port)
);

-- +goose Down
DROP TABLE IF EXISTS flow_aggregates;
