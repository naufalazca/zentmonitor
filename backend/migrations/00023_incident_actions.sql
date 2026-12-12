-- +goose Up
-- Incident actions are the team's response log for one incident: what was done,
-- by whom, optionally with a photo (photo_key points into the R2 bucket).
CREATE TABLE incident_actions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    action      text NOT NULL,
    photo_key   text,
    done_by     uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (length(btrim(action)) > 0)
);

-- Chronological reads per incident.
CREATE INDEX incident_actions_incident_idx ON incident_actions (incident_id, created_at);

-- +goose Down
DROP TABLE IF EXISTS incident_actions;
