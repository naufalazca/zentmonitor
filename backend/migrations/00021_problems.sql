-- +goose Up
-- Problem-only log, split by source: 'poller' failures (a target could not be
-- polled or its metrics stored) and 'app' failures (HTTP 5xx / panic). Normal
-- operations never write here.
--
-- One row per disturbance, not per attempt: fingerprint identifies the ongoing
-- problem, so a device that stays down keeps incrementing occurrences on the
-- same row until a clean poll sets resolved_at. The partial unique index is what
-- makes the upsert idempotent while leaving resolved history intact.
CREATE TABLE problems (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source      text NOT NULL CHECK (source IN ('poller', 'app')),
    kind        text NOT NULL,
    severity    text NOT NULL CHECK (severity IN ('warning', 'error', 'critical')),
    fingerprint text NOT NULL,
    target_id   uuid REFERENCES targets(id) ON DELETE CASCADE,
    message     text NOT NULL,
    detail      text NOT NULL DEFAULT '',
    occurrences int  NOT NULL DEFAULT 1 CHECK (occurrences > 0),
    first_seen  timestamptz NOT NULL DEFAULT now(),
    last_seen   timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    CHECK (resolved_at IS NULL OR resolved_at >= first_seen)
);

-- One open row per fingerprint; a recurring problem bumps it instead of spamming.
CREATE UNIQUE INDEX problems_open_fingerprint_idx
    ON problems (fingerprint)
    WHERE resolved_at IS NULL;

CREATE INDEX problems_last_seen_idx ON problems (last_seen DESC);
CREATE INDEX problems_open_source_idx
    ON problems (source, last_seen DESC)
    WHERE resolved_at IS NULL;
-- Resolve-on-clean-poll probes by target; keep that a partial index probe.
CREATE INDEX problems_open_target_idx
    ON problems (target_id)
    WHERE resolved_at IS NULL AND source = 'poller';

-- +goose Down
DROP TABLE IF EXISTS problems;
