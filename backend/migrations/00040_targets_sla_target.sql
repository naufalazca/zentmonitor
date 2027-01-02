-- +goose Up
-- Per-device SLA target override. NULL means "use the global target" stored in
-- app_settings (key 'sla', field target_pct).
ALTER TABLE targets
    ADD COLUMN IF NOT EXISTS sla_target_pct double precision
    CHECK (sla_target_pct IS NULL OR (sla_target_pct > 0 AND sla_target_pct <= 100));

-- +goose Down
ALTER TABLE targets DROP COLUMN IF EXISTS sla_target_pct;
