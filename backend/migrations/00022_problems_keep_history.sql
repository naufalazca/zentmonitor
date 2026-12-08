-- +goose Up
-- A problem row is history: it must outlive the target it describes. The old
-- ON DELETE CASCADE erased a device's whole incident record with the device,
-- so the FK becomes ON DELETE SET NULL plus a name snapshot (a NULL target_id
-- can no longer be joined).
ALTER TABLE problems ADD COLUMN target_name text NOT NULL DEFAULT '';

UPDATE problems p
   SET target_name = t.name
  FROM targets t
 WHERE t.id = p.target_id;

ALTER TABLE problems DROP CONSTRAINT problems_target_id_fkey;
ALTER TABLE problems ADD CONSTRAINT problems_target_id_fkey
    FOREIGN KEY (target_id) REFERENCES targets(id) ON DELETE SET NULL;

-- +goose Down
-- Re-adding CASCADE would delete the rows this migration protects; the orphans
-- have no parent left, so they must go first.
DELETE FROM problems WHERE target_id IS NULL;
ALTER TABLE problems DROP CONSTRAINT problems_target_id_fkey;
ALTER TABLE problems ADD CONSTRAINT problems_target_id_fkey
    FOREIGN KEY (target_id) REFERENCES targets(id) ON DELETE CASCADE;
ALTER TABLE problems DROP COLUMN target_name;
