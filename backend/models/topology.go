package models

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// DeviceFingerprint holds chassis-level SNMP identity collected for a target.
type DeviceFingerprint struct {
	TargetID    string    `json:"target_id"`
	SysName     string    `json:"sys_name"`
	SysDescr    string    `json:"sys_descr"`
	SysObjectID string    `json:"sys_object_id"`
	ChassisID   string    `json:"chassis_id"`
	ScannedAt   time.Time `json:"scanned_at"`
	LastError   string    `json:"last_error"`
}

// DeviceInterface is one SNMP interface row stored for neighbor correlation.
type DeviceInterface struct {
	TargetID    string    `json:"target_id"`
	IfIndex     string    `json:"if_index"`
	Name        string    `json:"name"`
	Descr       string    `json:"descr"`
	Alias       string    `json:"alias"`
	IfType      int       `json:"if_type"`
	SpeedBps    int64     `json:"speed_bps"`
	OperStatus  int       `json:"oper_status"`
	MACAddress  string    `json:"mac_address"`
	IPAddresses []string  `json:"ip_addresses"`
	LastSeenAt  time.Time `json:"last_seen_at"`
}

// DiscoveredNeighbor is a raw neighbor observation reported by a scanned target.
type DiscoveredNeighbor struct {
	ID              string    `json:"id"`
	SourceTargetID  string    `json:"source_target_id"`
	LocalIfIndex    string    `json:"local_if_index"`
	LocalIfName     string    `json:"local_if_name"`
	ObservationKey  string    `json:"observation_key"`
	Protocol        string    `json:"protocol"`
	RemoteIP        string    `json:"remote_ip"`
	RemoteMAC       string    `json:"remote_mac"`
	RemoteChassisID string    `json:"remote_chassis_id"`
	RemoteIdentity  string    `json:"remote_identity"`
	RemotePlatform  string    `json:"remote_platform"`
	RemoteVersion   string    `json:"remote_version"`
	RemotePortID    string    `json:"remote_port_id"`
	RemotePortDesc  string    `json:"remote_port_desc"`
	MatchedTargetID *string   `json:"matched_target_id,omitempty"`
	MatchedIfIndex  string    `json:"matched_if_index"`
	MatchMethod     string    `json:"match_method"`
	Confidence      string    `json:"confidence"`
	UnmanagedKey    string    `json:"unmanaged_key"`
	State           string    `json:"state"`
	MissedScans     int       `json:"missed_scans"`
	FirstSeenAt     time.Time `json:"first_seen_at"`
	LastSeenAt      time.Time `json:"last_seen_at"`
}

// NeighborMatchUpdate carries the entity-resolution result for one observation.
type NeighborMatchUpdate struct {
	ID              string
	MatchedTargetID *string
	MatchedIfIndex  string
	MatchMethod     string
	Confidence      string
	UnmanagedKey    string
}

// TopologyLink is a canonical interface-to-interface edge derived from
// correlated neighbor observations (or created manually in phase 2).
type TopologyLink struct {
	ID            string    `json:"id"`
	LinkKey       string    `json:"link_key"`
	SourceKind    string    `json:"source_kind"`
	SourceID      string    `json:"source_id"`
	SourceIfIndex string    `json:"source_if_index"`
	SourceIfName  string    `json:"source_if_name"`
	SourceIfAlias string    `json:"source_if_alias"`
	TargetKind    string    `json:"target_kind"`
	TargetID      string    `json:"target_id"`
	TargetIfIndex string    `json:"target_if_index"`
	TargetIfName  string    `json:"target_if_name"`
	TargetIfAlias string    `json:"target_if_alias"`
	Protocol      string    `json:"protocol"`
	Bidirectional bool      `json:"bidirectional"`
	Confidence    string    `json:"confidence"`
	SharedSegment bool      `json:"shared_segment"`
	IsManual      bool      `json:"is_manual"`
	State         string    `json:"state"`
	FirstSeenAt   time.Time `json:"first_seen_at"`
	LastSeenAt    time.Time `json:"last_seen_at"`
}

// TopologyNodePosition stores operator-pinned canvas coordinates for one node.
type TopologyNodePosition struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// TopologyLayout holds saved node positions for a topology view scope.
type TopologyLayout struct {
	Scope     string                          `json:"scope"`
	Positions map[string]TopologyNodePosition `json:"positions"`
	UpdatedAt time.Time                       `json:"updated_at"`
}

func (s *DB) UpsertDeviceFingerprint(ctx context.Context, fp DeviceFingerprint) error {
	if fp.LastError != "" {
		// Keep prior identity fields intact when a scan fails so an unreachable
		// router stays recognizable on the map with its error message attached.
		_, err := s.pool.Exec(ctx, `
			INSERT INTO device_fingerprints (target_id, sys_name, sys_descr, sys_object_id, chassis_id, scanned_at, last_error)
			VALUES ($1, $2, $3, $4, $5, now(), $6)
			ON CONFLICT (target_id) DO UPDATE SET
				scanned_at = now(),
				last_error = EXCLUDED.last_error`,
			fp.TargetID, fp.SysName, fp.SysDescr, fp.SysObjectID, fp.ChassisID, fp.LastError,
		)
		return err
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO device_fingerprints (target_id, sys_name, sys_descr, sys_object_id, chassis_id, scanned_at, last_error)
		VALUES ($1, $2, $3, $4, $5, now(), '')
		ON CONFLICT (target_id) DO UPDATE SET
			sys_name      = EXCLUDED.sys_name,
			sys_descr     = EXCLUDED.sys_descr,
			sys_object_id = EXCLUDED.sys_object_id,
			chassis_id    = EXCLUDED.chassis_id,
			scanned_at    = now(),
			last_error    = ''`,
		fp.TargetID, fp.SysName, fp.SysDescr, fp.SysObjectID, fp.ChassisID,
	)
	return err
}

func (s *DB) ListDeviceFingerprints(ctx context.Context) ([]DeviceFingerprint, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT target_id, sys_name, sys_descr, sys_object_id, chassis_id, scanned_at, last_error
		FROM device_fingerprints
		ORDER BY target_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]DeviceFingerprint, 0)
	for rows.Next() {
		var fp DeviceFingerprint
		if err := rows.Scan(&fp.TargetID, &fp.SysName, &fp.SysDescr, &fp.SysObjectID, &fp.ChassisID, &fp.ScannedAt, &fp.LastError); err != nil {
			return nil, err
		}
		out = append(out, fp)
	}
	return out, rows.Err()
}

func (s *DB) GetDeviceFingerprint(ctx context.Context, targetID string) (DeviceFingerprint, error) {
	var fp DeviceFingerprint
	err := s.pool.QueryRow(ctx, `
		SELECT target_id, sys_name, sys_descr, sys_object_id, chassis_id, scanned_at, last_error
		FROM device_fingerprints
		WHERE target_id = $1`, targetID,
	).Scan(&fp.TargetID, &fp.SysName, &fp.SysDescr, &fp.SysObjectID, &fp.ChassisID, &fp.ScannedAt, &fp.LastError)
	if errors.Is(err, pgx.ErrNoRows) {
		return fp, ErrNotFound
	}
	return fp, err
}

func (s *DB) ReplaceDeviceInterfaces(ctx context.Context, targetID string, ifaces []DeviceInterface) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if len(ifaces) == 0 {
		if _, err := tx.Exec(ctx, `DELETE FROM device_interfaces WHERE target_id = $1`, targetID); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}

	keep := make([]string, 0, len(ifaces))
	batch := &pgx.Batch{}
	for _, iface := range ifaces {
		ips := iface.IPAddresses
		if ips == nil {
			ips = []string{}
		}
		keep = append(keep, iface.IfIndex)
		batch.Queue(`
			INSERT INTO device_interfaces (
				target_id, if_index, name, descr, alias, if_type,
				speed_bps, oper_status, mac_address, ip_addresses, last_seen_at
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
			ON CONFLICT (target_id, if_index) DO UPDATE SET
				name         = EXCLUDED.name,
				descr        = EXCLUDED.descr,
				alias        = EXCLUDED.alias,
				if_type      = EXCLUDED.if_type,
				speed_bps    = EXCLUDED.speed_bps,
				oper_status  = EXCLUDED.oper_status,
				mac_address  = EXCLUDED.mac_address,
				ip_addresses = EXCLUDED.ip_addresses,
				last_seen_at = now()`,
			targetID, iface.IfIndex, iface.Name, iface.Descr, iface.Alias,
			iface.IfType, iface.SpeedBps, iface.OperStatus, iface.MACAddress, ips,
		)
	}
	br := tx.SendBatch(ctx, batch)
	for range ifaces {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return err
		}
	}
	if err := br.Close(); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx,
		`DELETE FROM device_interfaces WHERE target_id = $1 AND NOT (if_index = ANY($2))`,
		targetID, keep,
	); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *DB) ListDeviceInterfaces(ctx context.Context, targetID string) ([]DeviceInterface, error) {
	var rows pgx.Rows
	var err error
	if targetID == "" {
		rows, err = s.pool.Query(ctx, `
			SELECT target_id, if_index, name, descr, alias, if_type,
			       speed_bps, oper_status, mac_address, ip_addresses, last_seen_at
			FROM device_interfaces
			ORDER BY target_id, if_index`)
	} else {
		rows, err = s.pool.Query(ctx, `
			SELECT target_id, if_index, name, descr, alias, if_type,
			       speed_bps, oper_status, mac_address, ip_addresses, last_seen_at
			FROM device_interfaces
			WHERE target_id = $1
			ORDER BY if_index`, targetID)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]DeviceInterface, 0)
	for rows.Next() {
		var it DeviceInterface
		if err := rows.Scan(
			&it.TargetID, &it.IfIndex, &it.Name, &it.Descr, &it.Alias, &it.IfType,
			&it.SpeedBps, &it.OperStatus, &it.MACAddress, &it.IPAddresses, &it.LastSeenAt,
		); err != nil {
			return nil, err
		}
		if it.IPAddresses == nil {
			it.IPAddresses = []string{}
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (s *DB) UpsertDiscoveredNeighbors(ctx context.Context, sourceTargetID string, obs []DiscoveredNeighbor, staleMisses int) error {
	if staleMisses < 1 {
		staleMisses = 1
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	seenIfIndexes := make([]string, 0, len(obs))
	seenObsKeys := make([]string, 0, len(obs))
	if len(obs) > 0 {
		batch := &pgx.Batch{}
		for _, n := range obs {
			seenIfIndexes = append(seenIfIndexes, n.LocalIfIndex)
			seenObsKeys = append(seenObsKeys, n.ObservationKey)
			batch.Queue(`
				INSERT INTO discovered_neighbors (
					source_target_id, local_if_index, local_if_name, observation_key,
					protocol, remote_ip, remote_mac, remote_chassis_id,
					remote_identity, remote_platform, remote_version,
					remote_port_id, remote_port_desc,
					state, missed_scans, first_seen_at, last_seen_at
				) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'active',0,now(),now())
				ON CONFLICT (source_target_id, local_if_index, observation_key) DO UPDATE SET
					local_if_name     = EXCLUDED.local_if_name,
					protocol          = EXCLUDED.protocol,
					remote_ip         = EXCLUDED.remote_ip,
					remote_mac        = EXCLUDED.remote_mac,
					remote_chassis_id = EXCLUDED.remote_chassis_id,
					remote_identity   = EXCLUDED.remote_identity,
					remote_platform   = EXCLUDED.remote_platform,
					remote_version    = EXCLUDED.remote_version,
					remote_port_id    = EXCLUDED.remote_port_id,
					remote_port_desc  = EXCLUDED.remote_port_desc,
					state             = 'active',
					missed_scans      = 0,
					last_seen_at      = now()`,
				sourceTargetID, n.LocalIfIndex, n.LocalIfName, n.ObservationKey,
				n.Protocol, n.RemoteIP, n.RemoteMAC, n.RemoteChassisID,
				n.RemoteIdentity, n.RemotePlatform, n.RemoteVersion,
				n.RemotePortID, n.RemotePortDesc,
			)
		}
		br := tx.SendBatch(ctx, batch)
		for range obs {
			if _, err := br.Exec(); err != nil {
				br.Close()
				return err
			}
		}
		if err := br.Close(); err != nil {
			return err
		}
	}

	if len(seenIfIndexes) == 0 {
		if _, err := tx.Exec(ctx, `
			UPDATE discovered_neighbors
			SET missed_scans = missed_scans + 1,
			    state = CASE WHEN missed_scans + 1 >= $2 THEN 'stale' ELSE state END
			WHERE source_target_id = $1`,
			sourceTargetID, staleMisses,
		); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec(ctx, `
			UPDATE discovered_neighbors
			SET missed_scans = missed_scans + 1,
			    state = CASE WHEN missed_scans + 1 >= $4 THEN 'stale' ELSE state END
			WHERE source_target_id = $1
			  AND NOT EXISTS (
			      SELECT 1
			      FROM unnest($2::text[], $3::text[]) AS s(if_idx, obs_key)
			      WHERE s.if_idx = discovered_neighbors.local_if_index
			        AND s.obs_key = discovered_neighbors.observation_key
			  )`,
			sourceTargetID, seenIfIndexes, seenObsKeys, staleMisses,
		); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (s *DB) ListDiscoveredNeighbors(ctx context.Context, sourceTargetID string) ([]DiscoveredNeighbor, error) {
	var rows pgx.Rows
	var err error
	const cols = `
		id, source_target_id, local_if_index, local_if_name, observation_key,
		protocol, remote_ip, remote_mac, remote_chassis_id,
		remote_identity, remote_platform, remote_version,
		remote_port_id, remote_port_desc,
		matched_target_id, matched_if_index, match_method, confidence, unmanaged_key,
		state, missed_scans, first_seen_at, last_seen_at`
	if sourceTargetID == "" {
		rows, err = s.pool.Query(ctx, `SELECT `+cols+` FROM discovered_neighbors ORDER BY source_target_id, local_if_index, observation_key`)
	} else {
		rows, err = s.pool.Query(ctx, `SELECT `+cols+` FROM discovered_neighbors WHERE source_target_id = $1 ORDER BY local_if_index, observation_key`, sourceTargetID)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]DiscoveredNeighbor, 0)
	for rows.Next() {
		var n DiscoveredNeighbor
		if err := rows.Scan(
			&n.ID, &n.SourceTargetID, &n.LocalIfIndex, &n.LocalIfName, &n.ObservationKey,
			&n.Protocol, &n.RemoteIP, &n.RemoteMAC, &n.RemoteChassisID,
			&n.RemoteIdentity, &n.RemotePlatform, &n.RemoteVersion,
			&n.RemotePortID, &n.RemotePortDesc,
			&n.MatchedTargetID, &n.MatchedIfIndex, &n.MatchMethod, &n.Confidence, &n.UnmanagedKey,
			&n.State, &n.MissedScans, &n.FirstSeenAt, &n.LastSeenAt,
		); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (s *DB) UpdateNeighborMatches(ctx context.Context, updates []NeighborMatchUpdate) error {
	if len(updates) == 0 {
		return nil
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	batch := &pgx.Batch{}
	for _, u := range updates {
		batch.Queue(`
			UPDATE discovered_neighbors
			SET matched_target_id = $1,
			    matched_if_index  = $2,
			    match_method      = $3,
			    confidence        = $4,
			    unmanaged_key     = $5
			WHERE id = $6`,
			u.MatchedTargetID, u.MatchedIfIndex, u.MatchMethod, u.Confidence, u.UnmanagedKey, u.ID,
		)
	}
	br := tx.SendBatch(ctx, batch)
	for range updates {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return err
		}
	}
	if err := br.Close(); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *DB) ReplaceAutoTopologyLinks(ctx context.Context, links []TopologyLink) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if len(links) == 0 {
		if _, err := tx.Exec(ctx, `DELETE FROM topology_links WHERE is_manual = false`); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}

	keep := make([]string, 0, len(links))
	batch := &pgx.Batch{}
	for _, l := range links {
		keep = append(keep, l.LinkKey)
		batch.Queue(`
			INSERT INTO topology_links (
				link_key, source_kind, source_id, source_if_index, source_if_name, source_if_alias,
				target_kind, target_id, target_if_index, target_if_name, target_if_alias,
				protocol, bidirectional, confidence, shared_segment, is_manual, state,
				first_seen_at, last_seen_at
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,false,$16,$17,$18)
			ON CONFLICT (link_key) DO UPDATE SET
				source_kind     = EXCLUDED.source_kind,
				source_id       = EXCLUDED.source_id,
				source_if_index = EXCLUDED.source_if_index,
				source_if_name  = EXCLUDED.source_if_name,
				source_if_alias = EXCLUDED.source_if_alias,
				target_kind     = EXCLUDED.target_kind,
				target_id       = EXCLUDED.target_id,
				target_if_index = EXCLUDED.target_if_index,
				target_if_name  = EXCLUDED.target_if_name,
				target_if_alias = EXCLUDED.target_if_alias,
				protocol        = EXCLUDED.protocol,
				bidirectional   = EXCLUDED.bidirectional,
				confidence      = EXCLUDED.confidence,
				shared_segment  = EXCLUDED.shared_segment,
				state           = EXCLUDED.state,
				last_seen_at    = EXCLUDED.last_seen_at
			WHERE topology_links.is_manual = false`,
			l.LinkKey, l.SourceKind, l.SourceID, l.SourceIfIndex, l.SourceIfName, l.SourceIfAlias,
			l.TargetKind, l.TargetID, l.TargetIfIndex, l.TargetIfName, l.TargetIfAlias,
			l.Protocol, l.Bidirectional, l.Confidence, l.SharedSegment, l.State,
			l.FirstSeenAt, l.LastSeenAt,
		)
	}
	br := tx.SendBatch(ctx, batch)
	for range links {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return err
		}
	}
	if err := br.Close(); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx,
		`DELETE FROM topology_links WHERE is_manual = false AND NOT (link_key = ANY($1))`,
		keep,
	); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *DB) PruneStaleTopology(ctx context.Context, maxAge time.Duration) error {
	if maxAge <= 0 {
		return nil
	}
	cutoff := time.Now().Add(-maxAge)
	if _, err := s.pool.Exec(ctx,
		`DELETE FROM discovered_neighbors WHERE state = 'stale' AND last_seen_at < $1`,
		cutoff,
	); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx,
		`DELETE FROM topology_links WHERE is_manual = false AND state = 'stale' AND last_seen_at < $1`,
		cutoff,
	)
	return err
}

func (s *DB) ListTopologyLinks(ctx context.Context) ([]TopologyLink, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, link_key, source_kind, source_id, source_if_index, source_if_name, source_if_alias,
		       target_kind, target_id, target_if_index, target_if_name, target_if_alias,
		       protocol, bidirectional, confidence, shared_segment, is_manual, state,
		       first_seen_at, last_seen_at
		FROM topology_links
		ORDER BY link_key`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]TopologyLink, 0)
	for rows.Next() {
		var l TopologyLink
		if err := rows.Scan(
			&l.ID, &l.LinkKey, &l.SourceKind, &l.SourceID, &l.SourceIfIndex, &l.SourceIfName, &l.SourceIfAlias,
			&l.TargetKind, &l.TargetID, &l.TargetIfIndex, &l.TargetIfName, &l.TargetIfAlias,
			&l.Protocol, &l.Bidirectional, &l.Confidence, &l.SharedSegment, &l.IsManual, &l.State,
			&l.FirstSeenAt, &l.LastSeenAt,
		); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func (s *DB) GetTopologyLayout(ctx context.Context, scope string) (TopologyLayout, error) {
	var raw []byte
	var updatedAt time.Time
	err := s.pool.QueryRow(ctx,
		`SELECT positions, updated_at FROM topology_layouts WHERE scope = $1`, scope,
	).Scan(&raw, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return TopologyLayout{Scope: scope, Positions: map[string]TopologyNodePosition{}}, nil
	}
	if err != nil {
		return TopologyLayout{}, err
	}
	pos := map[string]TopologyNodePosition{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &pos); err != nil {
			return TopologyLayout{}, err
		}
	}
	return TopologyLayout{Scope: scope, Positions: pos, UpdatedAt: updatedAt}, nil
}

func (s *DB) SaveTopologyLayout(ctx context.Context, scope string, positions map[string]TopologyNodePosition, userID *string) (TopologyLayout, error) {
	if positions == nil {
		positions = map[string]TopologyNodePosition{}
	}
	raw, err := json.Marshal(positions)
	if err != nil {
		return TopologyLayout{}, err
	}
	var stored []byte
	var updatedAt time.Time
	err = s.pool.QueryRow(ctx, `
		INSERT INTO topology_layouts (scope, positions, updated_by, updated_at)
		VALUES ($1, $2::jsonb, $3, now())
		ON CONFLICT (scope) DO UPDATE SET
			positions  = EXCLUDED.positions,
			updated_by = EXCLUDED.updated_by,
			updated_at = now()
		RETURNING positions, updated_at`,
		scope, string(raw), userID,
	).Scan(&stored, &updatedAt)
	if err != nil {
		return TopologyLayout{}, err
	}
	pos := map[string]TopologyNodePosition{}
	if len(stored) > 0 {
		if err := json.Unmarshal(stored, &pos); err != nil {
			return TopologyLayout{}, err
		}
	}
	return TopologyLayout{Scope: scope, Positions: pos, UpdatedAt: updatedAt}, nil
}

func (s *DB) DeleteTopologyLayout(ctx context.Context, scope string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM topology_layouts WHERE scope = $1`, scope)
	return err
}
