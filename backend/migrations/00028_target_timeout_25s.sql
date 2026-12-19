-- +goose Up
-- AJN ANJIR still timed out a 20s walk (enrich_failed, icmp.up stalled 600s,
-- ifInOctets gap 1500s) even after Retries:1. The 300s window leaves room for
-- a 25s walk plus in-interval retries, so raise the default and existing rows.
ALTER TABLE targets ALTER COLUMN timeout_seconds SET DEFAULT 25;

UPDATE targets
   SET timeout_seconds = 25
 WHERE timeout_seconds < 25;

-- +goose Down
ALTER TABLE targets ALTER COLUMN timeout_seconds SET DEFAULT 20;
UPDATE targets SET timeout_seconds = 20 WHERE timeout_seconds = 25;
