-- +goose Up
-- Corporates group devices so a client user only sees their own fleet.
CREATE TABLE corporates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Users: one row per login. role gates API access; client rows must carry a
-- corporate_id, manager/superadmin rows leave it NULL (global scope). RESTRICT
-- on the FK stops deleting a corporate from silently turning its client users
-- into unscoped (global) readers.
CREATE TABLE users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    username      text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role          text NOT NULL CHECK (role IN ('superadmin', 'manager', 'client')),
    corporate_id  uuid REFERENCES corporates(id) ON DELETE RESTRICT,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (role <> 'client' OR corporate_id IS NOT NULL)
);

-- Existing targets stay unowned (NULL) and remain visible to global roles. The
-- FK restricts corporate deletion while targets reference it, so devices can
-- never silently fall back to the global (NULL) scope.
ALTER TABLE targets ADD COLUMN corporate_id uuid REFERENCES corporates(id) ON DELETE RESTRICT;

CREATE INDEX targets_corporate_id_idx ON targets (corporate_id);

-- +goose Down
ALTER TABLE targets DROP COLUMN IF EXISTS corporate_id;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS corporates;
