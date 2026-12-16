-- +goose Up
-- Slow SNMP devices (AJN ANJIR, ROUTER TAMBAN, AJN ALALAK, SUNGAI LULUT,
-- NEUCENTRIX) timed out a 10s walk, so 2-4 of 30 five-minute buckets lost
-- ifInOctets/hrProcessorLoad/sysUpTime. The 300s window leaves room for a 20s
-- walk plus in-interval retries, so raise the default and existing rows.
ALTER TABLE targets ALTER COLUMN timeout_seconds SET DEFAULT 20;

UPDATE targets
   SET timeout_seconds = 20
 WHERE timeout_seconds < 20;

-- +goose Down
ALTER TABLE targets ALTER COLUMN timeout_seconds SET DEFAULT 10;
UPDATE targets SET timeout_seconds = 10 WHERE timeout_seconds = 20;
