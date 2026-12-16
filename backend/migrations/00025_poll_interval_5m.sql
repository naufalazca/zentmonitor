-- +goose Up
-- Poll every icmp/snmp target every 5 minutes (was 1 minute in 00020).
-- Rationale: 1-minute samples made the stored data large and the graph
-- resolution busier than the UI needs; 300s matches the metrics_5m cagg and
-- the graph bucket floor. Script targets (OLT scrapers) keep their own cadence.
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 300;

UPDATE targets
   SET interval_seconds = 300
 WHERE kind <> 'script'
   AND interval_seconds <> 300;

-- +goose Down
-- Per-row cadences are not restored. Only the column default goes back.
ALTER TABLE targets ALTER COLUMN interval_seconds SET DEFAULT 60;
