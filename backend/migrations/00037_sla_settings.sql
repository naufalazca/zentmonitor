-- +goose Up
-- Global runtime settings stored as JSONB per key so SLA policy (and future
-- configurable policies) can be changed without hardcoding or redeploying.
CREATE TABLE IF NOT EXISTS app_settings (
    key        text PRIMARY KEY,
    value      jsonb NOT NULL,
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO app_settings (key, value)
VALUES ('sla', '{"count_kita": true, "count_vendor": true, "count_pelanggan": false, "count_unclassified": true}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- +goose Down
DROP TABLE IF EXISTS app_settings;
