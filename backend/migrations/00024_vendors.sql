-- +goose Up
-- Vendors: third parties whose links/circuits carry our monitored devices.
-- A device may or may not go through one (0..1): vendor_id is nullable.
-- circuit_id (CID) lives on the target because one device = one circuit number.
CREATE TABLE vendors (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL CHECK (length(btrim(name)) > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE targets ADD COLUMN vendor_id uuid REFERENCES vendors(id) ON DELETE SET NULL;
ALTER TABLE targets ADD COLUMN circuit_id text;
CREATE INDEX targets_vendor_id_idx ON targets (vendor_id);

-- Segment of Fault: which party owned the faulted segment. Snapshot at the
-- incident level — the device's vendor may change later, the incident must
-- still record who was at fault when it happened.
ALTER TABLE incidents ADD COLUMN sof text CHECK (sof IN ('kita', 'vendor', 'pelanggan'));
ALTER TABLE incidents ADD COLUMN vendor_id uuid REFERENCES vendors(id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE incidents DROP COLUMN IF EXISTS vendor_id;
ALTER TABLE incidents DROP COLUMN IF EXISTS sof;
ALTER TABLE targets DROP COLUMN IF EXISTS circuit_id;
ALTER TABLE targets DROP COLUMN IF EXISTS vendor_id;
DROP TABLE IF EXISTS vendors;
