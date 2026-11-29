-- +goose Up
-- Distinguish credential families so one table can drive more than the C-DATA
-- scraper later (e.g. other OLT vendors/scripts). Default keeps existing rows.
ALTER TABLE olt_credentials
    ADD COLUMN kind text NOT NULL DEFAULT 'cdata';

-- +goose Down
ALTER TABLE olt_credentials DROP COLUMN IF EXISTS kind;
