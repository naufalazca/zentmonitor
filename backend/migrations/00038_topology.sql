-- +goose Up
-- Auto-detected network topology state (relational, separate from the metrics
-- hypertable). Works identically on plain Postgres and TimescaleDB.

CREATE TABLE device_fingerprints (
    target_id     uuid PRIMARY KEY REFERENCES targets(id) ON DELETE CASCADE,
    sys_name      text NOT NULL DEFAULT '',
    sys_descr     text NOT NULL DEFAULT '',
    sys_object_id text NOT NULL DEFAULT '',
    chassis_id    text NOT NULL DEFAULT '',
    scanned_at    timestamptz NOT NULL DEFAULT now(),
    last_error    text NOT NULL DEFAULT ''
);

CREATE TABLE device_interfaces (
    target_id    uuid NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    if_index     text NOT NULL,
    name         text NOT NULL DEFAULT '',
    descr        text NOT NULL DEFAULT '',
    alias        text NOT NULL DEFAULT '',
    if_type      int NOT NULL DEFAULT 0,
    speed_bps    bigint NOT NULL DEFAULT 0,
    oper_status  int NOT NULL DEFAULT 0,
    mac_address  text NOT NULL DEFAULT '',
    ip_addresses text[] NOT NULL DEFAULT '{}',
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (target_id, if_index)
);

CREATE INDEX device_interfaces_mac_idx ON device_interfaces (mac_address) WHERE mac_address <> '';

CREATE TABLE discovered_neighbors (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_target_id  uuid NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    local_if_index    text NOT NULL,
    local_if_name     text NOT NULL DEFAULT '',
    observation_key   text NOT NULL,
    protocol          text NOT NULL CHECK (protocol IN ('lldp', 'cdp', 'mikrotik')),
    remote_ip         text NOT NULL DEFAULT '',
    remote_mac        text NOT NULL DEFAULT '',
    remote_chassis_id text NOT NULL DEFAULT '',
    remote_identity   text NOT NULL DEFAULT '',
    remote_platform   text NOT NULL DEFAULT '',
    remote_version    text NOT NULL DEFAULT '',
    remote_port_id    text NOT NULL DEFAULT '',
    remote_port_desc  text NOT NULL DEFAULT '',
    matched_target_id uuid REFERENCES targets(id) ON DELETE SET NULL,
    matched_if_index  text NOT NULL DEFAULT '',
    match_method      text NOT NULL DEFAULT 'unmatched',
    confidence        text NOT NULL DEFAULT 'low',
    unmanaged_key     text NOT NULL DEFAULT '',
    state             text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'stale')),
    missed_scans      int NOT NULL DEFAULT 0,
    first_seen_at     timestamptz NOT NULL DEFAULT now(),
    last_seen_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source_target_id, local_if_index, observation_key)
);

CREATE INDEX discovered_neighbors_source_idx ON discovered_neighbors (source_target_id);
CREATE INDEX discovered_neighbors_matched_idx ON discovered_neighbors (matched_target_id);

CREATE TABLE topology_links (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    link_key        text UNIQUE NOT NULL,
    source_kind     text NOT NULL CHECK (source_kind IN ('target', 'unmanaged')),
    source_id       text NOT NULL,
    source_if_index text NOT NULL DEFAULT '',
    source_if_name  text NOT NULL DEFAULT '',
    source_if_alias text NOT NULL DEFAULT '',
    target_kind     text NOT NULL CHECK (target_kind IN ('target', 'unmanaged')),
    target_id       text NOT NULL,
    target_if_index text NOT NULL DEFAULT '',
    target_if_name  text NOT NULL DEFAULT '',
    target_if_alias text NOT NULL DEFAULT '',
    protocol        text NOT NULL,
    bidirectional   boolean NOT NULL DEFAULT false,
    confidence      text NOT NULL DEFAULT 'medium',
    shared_segment  boolean NOT NULL DEFAULT false,
    is_manual       boolean NOT NULL DEFAULT false,
    state           text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'stale')),
    first_seen_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE topology_layouts (
    scope      text PRIMARY KEY,
    positions  jsonb NOT NULL DEFAULT '{}',
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE IF EXISTS topology_layouts;
DROP TABLE IF EXISTS topology_links;
DROP TABLE IF EXISTS discovered_neighbors;
DROP TABLE IF EXISTS device_interfaces;
DROP TABLE IF EXISTS device_fingerprints;
