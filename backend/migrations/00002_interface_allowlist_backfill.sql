-- +goose Up
-- Backfill the interface allowlist for SNMP targets that predate the explicit
-- allowlist semantics (empty/absent interfaces used to mean "all"). Legacy
-- targets get the ifIndexes they already have metrics for, so polling keeps
-- producing the same series until the user changes the selection.
--
-- Idempotent: the presence of interface_labels marks a target as migrated, so
-- a user who deliberately deselects every interface is never re-backfilled.
UPDATE targets t
SET config =
    t.config
    || jsonb_build_object(
        'interfaces',
        COALESCE((
            SELECT jsonb_agg(idx ORDER BY idx)
            FROM (
                SELECT DISTINCT m.labels->>'ifIndex' AS idx
                FROM metrics m
                WHERE m.target_id = t.id
                  AND m.labels ? 'ifIndex'
                  AND m.labels->>'ifIndex' IS NOT NULL
            ) s
        ), '[]'::jsonb),
        'interface_labels',
        COALESCE((
            SELECT jsonb_object_agg(idx, name)
            FROM (
                SELECT DISTINCT ON (m.labels->>'ifIndex')
                       m.labels->>'ifIndex' AS idx,
                       m.labels->>'name' AS name
                FROM metrics m
                WHERE m.target_id = t.id
                  AND m.labels ? 'ifIndex'
                  AND m.labels->>'ifIndex' IS NOT NULL
                  AND m.labels->>'name' IS NOT NULL
                  AND m.labels->>'name' <> ''
                ORDER BY m.labels->>'ifIndex', m.ts DESC
            ) s
        ), '{}'::jsonb)
    )
WHERE t.kind = 'snmp'
  AND COALESCE(t.config->>'interfaces', '[]') = '[]'
  AND NOT (t.config ? 'interface_labels');

-- +goose Down
-- Data backfill only; nothing to revert.
