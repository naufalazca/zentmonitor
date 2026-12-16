-- +goose Up
-- Script targets still carried per-row cadences (e.g. 120s / 360s); every
-- target now polls at the uniform 5-minute cadence.
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 300;

UPDATE targets
   SET interval_seconds = 300
 WHERE interval_seconds <> 300;

-- +goose Down
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 300;
