-- +goose Up
-- OLT C-DATA credentials. Poller injects these into the script collector env;
-- the Python client never talks to the database. Password stored as-is (same
-- trust model as the SNMP community string) and never returned by the API.
CREATE TABLE olt_credentials (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL UNIQUE,
    host       text NOT NULL,
    port       int NOT NULL DEFAULT 1005 CHECK (port BETWEEN 1 AND 65535),
    username   text NOT NULL,
    password   text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE IF EXISTS olt_credentials;
