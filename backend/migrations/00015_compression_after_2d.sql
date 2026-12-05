-- +goose Up
-- 00005 shipped add_compression_policy('metrics', INTERVAL '7 days') on 1-day
-- chunks. That combination never fires: a chunk only becomes eligible once it
-- is older than compress_after, so with 1-day chunks and a 7-day threshold the
-- table carries a full week of raw rows (~118 MB/day, ~830 MB plateau) before
-- the first chunk is ever compressed. The live install was hand-corrected to
-- '2 days', which left the repo and the running database disagreeing: a fresh
-- pgdata volume would recreate the policy at 7 days and silently return to the
-- raw plateau.
--
-- 2 days on 1-day chunks keeps exactly three chunks raw (today, yesterday, the
-- day before) ~350 MB plateau, and everything older is columnar (~26x).
--
-- Idempotent and guarded: a plain-Postgres fallback (no extension / no
-- hypertable) is a no-op. alter_job is preferred over remove+add because it
-- keeps the job id and its run history; add_compression_policy is only the
-- fallback for a volume where 00005 somehow left no policy behind.
-- +goose StatementBegin
DO $$
DECLARE
    hit int := 0;
BEGIN
    IF to_regclass('timescaledb_information.hypertables') IS NULL THEN
        RAISE NOTICE 'timescaledb not available, skip compression policy tuning';
        RETURN;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.hypertables
                    WHERE hypertable_name = 'metrics') THEN
        RAISE NOTICE 'metrics is not a hypertable, skip compression policy tuning';
        RETURN;
    END IF;

    PERFORM alter_job(j.job_id,
                      config => jsonb_set(j.config, '{compress_after}', '"2 days"'::jsonb, true))
       FROM timescaledb_information.jobs j
      WHERE j.application_name LIKE 'Columnstore Policy%'
        AND (j.config->>'hypertable_id')::int = (
              SELECT id FROM _timescaledb_catalog.hypertable
               WHERE table_name = 'metrics' AND schema_name = 'public');
    GET DIAGNOSTICS hit = ROW_COUNT;

    IF hit = 0 THEN
        PERFORM add_compression_policy('metrics', INTERVAL '2 days', if_not_exists => true);
        RAISE NOTICE 'no columnstore policy row found, added one at 2 days';
    ELSE
        RAISE NOTICE 'columnstore policy set to 2 days (% row)', hit;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
DECLARE
    hit int := 0;
BEGIN
    IF to_regclass('timescaledb_information.hypertables') IS NULL THEN
        RETURN;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.hypertables
                    WHERE hypertable_name = 'metrics') THEN
        RETURN;
    END IF;

    PERFORM alter_job(j.job_id,
                      config => jsonb_set(j.config, '{compress_after}', '"7 days"'::jsonb, true))
       FROM timescaledb_information.jobs j
      WHERE j.application_name LIKE 'Columnstore Policy%'
        AND (j.config->>'hypertable_id')::int = (
              SELECT id FROM _timescaledb_catalog.hypertable
               WHERE table_name = 'metrics' AND schema_name = 'public');
    GET DIAGNOSTICS hit = ROW_COUNT;

    IF hit = 0 THEN
        PERFORM add_compression_policy('metrics', INTERVAL '7 days', if_not_exists => true);
    END IF;
END
$$;
-- +goose StatementEnd
