-- +goose Up
-- The graph page no longer uses page layouts: it renders a fixed widget order
-- and never queries this table. Drop the stale 'graph' row written while it did.
DELETE FROM page_layouts WHERE page = 'graph';

-- +goose Down
-- Non-restorable: the row's content and timestamp are gone. Re-seed the old
-- default so a downgrade still has something to read.
INSERT INTO page_layouts (page, widgets)
VALUES ('graph', '["charts","olt","memory"]'::jsonb)
ON CONFLICT (page) DO NOTHING;
