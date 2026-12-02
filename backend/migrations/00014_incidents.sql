-- +goose Up
-- Incident RFO notes are operator-recorded outages, not derived from polling.
-- ended_at stays NULL while the outage is ongoing; it is set once service is
-- restored. A free-text rfo column keeps categories addable later.
CREATE TABLE incidents (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    target_id  uuid NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL,
    ended_at   timestamptz,
    rfo        text NOT NULL,
    created_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ended_at IS NULL OR ended_at >= started_at),
    CHECK (length(btrim(rfo)) > 0)
);

-- Range queries filter by overlap on time per target.
CREATE INDEX incidents_target_started_idx ON incidents (target_id, started_at DESC);
CREATE INDEX incidents_started_idx ON incidents (started_at);

-- +goose Down
DROP TABLE IF EXISTS incidents;
