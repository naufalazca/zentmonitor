-- +goose Up
-- Coarser default poll: 5 minutes instead of 1. Availability is sample-based
-- (avg of icmp.up), so 300s keeps outages visible while cutting write volume
-- 5x. Only the column default changes; rows already storing 60 keep their value.
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 300;

-- +goose Down
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 60;
