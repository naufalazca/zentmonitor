-- +goose Up
-- Layouts become per-user so a superadmin can arrange each user's dashboard.
-- Existing global rows are copied to every current user before the page-only
-- key is replaced, so nobody loses a saved layout.
ALTER TABLE page_layouts ADD COLUMN user_id uuid REFERENCES users(id) ON DELETE CASCADE;

-- Drop the page-only primary key first: copying the global row to every user
-- inserts many rows that share a page, which the old key would reject.
ALTER TABLE page_layouts DROP CONSTRAINT page_layouts_pkey;

INSERT INTO page_layouts (page, user_id, widgets, updated_at)
SELECT pl.page, u.id, pl.widgets, pl.updated_at
FROM page_layouts pl CROSS JOIN users u
WHERE pl.user_id IS NULL;

DELETE FROM page_layouts WHERE user_id IS NULL;

ALTER TABLE page_layouts ADD PRIMARY KEY (page, user_id);
ALTER TABLE page_layouts ALTER COLUMN user_id SET NOT NULL;

-- +goose Down
-- Collapse back to one row per page, then drop the column.
ALTER TABLE page_layouts DROP CONSTRAINT page_layouts_pkey;
DELETE FROM page_layouts a USING page_layouts b
WHERE a.page = b.page AND a.ctid < b.ctid;
ALTER TABLE page_layouts ADD PRIMARY KEY (page);
ALTER TABLE page_layouts DROP COLUMN user_id;
