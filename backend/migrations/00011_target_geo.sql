-- +goose Up
-- IP ownership (ASN) + country looked up from the local IPinfo Lite MMDB on
-- create/update. Country-level only (Lite has no city); hostnames are skipped.
ALTER TABLE targets
    ADD COLUMN IF NOT EXISTS ip_asn       text,
    ADD COLUMN IF NOT EXISTS as_name      text,
    ADD COLUMN IF NOT EXISTS as_domain    text,
    ADD COLUMN IF NOT EXISTS country_code text,
    ADD COLUMN IF NOT EXISTS country      text;

-- +goose Down
ALTER TABLE targets
    DROP COLUMN IF EXISTS ip_asn,
    DROP COLUMN IF EXISTS as_name,
    DROP COLUMN IF EXISTS as_domain,
    DROP COLUMN IF EXISTS country_code,
    DROP COLUMN IF EXISTS country;
