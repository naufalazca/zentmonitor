-- +goose Up
-- Chunk 7 hari bikin compression policy (compress_after 1 day) tidak bisa jalan
-- sampai chunk tutup. Harian = kompresi efektif tiap hari.
-- Chunk yang sudah ada tidak diregroup; hanya chunk baru yang 1 hari.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM set_chunk_time_interval('flow_as_aggregates', INTERVAL '1 day');
        PERFORM set_chunk_time_interval('flow_ip_aggregates', INTERVAL '1 day');
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
        PERFORM set_chunk_time_interval('flow_as_aggregates', INTERVAL '7 days');
        PERFORM set_chunk_time_interval('flow_ip_aggregates', INTERVAL '7 days');
    END IF;
END
$$;
-- +goose StatementEnd
