-- +goose Up
-- Retention raw netflow 14 hari. Rasio compression terukur 9,3x (1 jam data
-- 1,46M rows: 139 MB -> 15 MB), jadi 14 hari ~5 GB. Tanpa ini flow_* tumbuh
-- tanpa batas. Chunk 1 hari di-drop utuh per chunk: murah, tanpa vacuum.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM add_retention_policy('flow_ip_aggregates', INTERVAL '14 days', if_not_exists => true);
        PERFORM add_retention_policy('flow_as_aggregates', INTERVAL '14 days', if_not_exists => true);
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
    END IF;
END
$$;
-- +goose StatementEnd
