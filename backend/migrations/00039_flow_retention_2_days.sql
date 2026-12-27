-- +goose Up
-- Retention raw netflow 2 hari: UI hanya butuh 24 jam terakhir, 14 hari bikin
-- disk dan dump backup membengkak (flow ~4,9 GB/hari mentah). Compression 9,3x
-- terukur, jadi 2 hari ~0,7 GB setelah kompresi. Chunk 1 hari di-drop utuh.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM remove_retention_policy('flow_ip_aggregates', if_exists => true);
        PERFORM remove_retention_policy('flow_as_aggregates', if_exists => true);
        PERFORM add_retention_policy('flow_ip_aggregates', INTERVAL '2 days', if_not_exists => true);
        PERFORM add_retention_policy('flow_as_aggregates', INTERVAL '2 days', if_not_exists => true);
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM remove_retention_policy('flow_ip_aggregates', if_exists => true);
        PERFORM remove_retention_policy('flow_as_aggregates', if_exists => true);
        PERFORM add_retention_policy('flow_ip_aggregates', INTERVAL '14 days', if_not_exists => true);
        PERFORM add_retention_policy('flow_as_aggregates', INTERVAL '14 days', if_not_exists => true);
    END IF;
END
$$;
-- +goose StatementEnd
