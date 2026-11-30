-- +goose Up
-- Per-page dashboard layouts. Replaces the single-row dashboard_layout table
-- with one row per page so the dashboard and graph pages each keep their own
-- widget order.
CREATE TABLE page_layouts (
    page       text PRIMARY KEY,
    widgets    jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO page_layouts (page, widgets)
VALUES ('dashboard', '["stats","devices","health"]'::jsonb),
       ('graph', '["charts","olt","memory"]'::jsonb)
ON CONFLICT (page) DO NOTHING;

-- Carry over a dashboard layout the user saved while the single-row table was
-- live; its updated_at is preserved so ordering history is not reset.
INSERT INTO page_layouts (page, widgets, updated_at)
SELECT 'dashboard', widgets, updated_at FROM dashboard_layout
ON CONFLICT (page) DO UPDATE
    SET widgets = EXCLUDED.widgets, updated_at = EXCLUDED.updated_at;

DROP TABLE IF EXISTS dashboard_layout;

-- +goose Down
CREATE TABLE dashboard_layout (
    id         boolean PRIMARY KEY DEFAULT true CHECK (id),
    widgets    jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO dashboard_layout (widgets, updated_at)
SELECT widgets, updated_at FROM page_layouts WHERE page = 'dashboard'
ON CONFLICT (id) DO NOTHING;

DROP TABLE IF EXISTS page_layouts;
