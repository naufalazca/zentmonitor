-- +goose Up
-- Single-row global dashboard layout. The boolean PK plus CHECK makes a second
-- row impossible; the seed only applies to a fresh install and never overwrites
-- a layout the user already saved.
CREATE TABLE dashboard_layout (
    id         boolean PRIMARY KEY DEFAULT true CHECK (id),
    widgets    jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO dashboard_layout (widgets)
VALUES ('["stats","devices","health"]')
ON CONFLICT (id) DO NOTHING;

-- +goose Down
DROP TABLE IF EXISTS dashboard_layout;
