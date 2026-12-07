-- +goose Up
-- Uniform poll cadence: every icmp/snmp target writes one sample per minute.
-- Rationale: the API buckets a 1-hour range at 60s, so a 300s target rendered a
-- chart that was ~75% empty and read as missing data. One cadence also lets
-- availability judge gaps from a single constant instead of a per-target value.
-- Script targets (OLT scrapers) are excluded: a single scrape can run for
-- minutes, so a 60s schedule would queue scrapes on top of each other.
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 60;

UPDATE targets
   SET interval_seconds = 60
 WHERE kind <> 'script'
   AND interval_seconds <> 60;

-- +goose Down
-- Per-row cadences are not restored (they were a configuration accident, not a
-- record). Only the column default goes back.
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 300;
