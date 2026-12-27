package services

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"sort"
	"strings"
	"time"

	"zentmonitor/models"
	"zentmonitor/snmpoid"
	"zentmonitor/topology"
)

const (
	defaultTopologyLayoutScope = "global"
	maxTopologyLayoutNodes     = 2000
)

// TopologyStore is the persistence slice required by TopologyService.
type TopologyStore interface {
	ListTargets(ctx context.Context) ([]models.Target, error)
	GetTarget(ctx context.Context, id string) (models.Target, error)
	ListDeviceFingerprints(ctx context.Context) ([]models.DeviceFingerprint, error)
	GetDeviceFingerprint(ctx context.Context, targetID string) (models.DeviceFingerprint, error)
	ListDeviceInterfaces(ctx context.Context, targetID string) ([]models.DeviceInterface, error)
	ListDiscoveredNeighbors(ctx context.Context, sourceTargetID string) ([]models.DiscoveredNeighbor, error)
	ListTopologyLinks(ctx context.Context) ([]models.TopologyLink, error)
	GetTopologyLayout(ctx context.Context, scope string) (models.TopologyLayout, error)
	SaveTopologyLayout(ctx context.Context, scope string, positions map[string]models.TopologyNodePosition, userID *string) (models.TopologyLayout, error)
	DeleteTopologyLayout(ctx context.Context, scope string) error
	LatestMetrics(ctx context.Context, targetID string) ([]models.Metric, error)
}

// TopologyScanner exposes on-demand triggers and live progress from topology.Runner.
type TopologyScanner interface {
	TriggerScan(targetID string) (bool, topology.ScanStatus)
	Status() topology.ScanStatus
}

// TopologyNode is a managed target or deduplicated unmanaged neighbor node.
type TopologyNode struct {
	ID             string                       `json:"id"`
	Kind           string                       `json:"kind"` // "target" | "unmanaged"
	TargetID       string                       `json:"target_id,omitempty"`
	Name           string                       `json:"name"`
	Host           string                       `json:"host,omitempty"`
	VendorProfile  string                       `json:"vendor_profile,omitempty"`
	SysName        string                       `json:"sys_name,omitempty"`
	Platform       string                       `json:"platform,omitempty"`
	Version        string                       `json:"version,omitempty"`
	MAC            string                       `json:"mac,omitempty"`
	CorporateID    *string                      `json:"corporate_id,omitempty"`
	Status         string                       `json:"status"` // "up" | "down" | "unknown" | "unmanaged"
	RTTMs          *float64                     `json:"rtt_ms,omitempty"`
	CPUPct         *float64                     `json:"cpu_pct,omitempty"`
	MemPct         *float64                     `json:"mem_pct,omitempty"`
	InterfaceCount int                          `json:"interface_count"`
	ConnectedCount int                          `json:"connected_count"`
	LastScannedAt  *time.Time                   `json:"last_scanned_at,omitempty"`
	ScanError      string                       `json:"scan_error,omitempty"`
	Position       *models.TopologyNodePosition `json:"position,omitempty"`
}

// TopologyEdge is a canonical link enriched with live operational metrics.
type TopologyEdge struct {
	ID               string    `json:"id"`
	LinkKey          string    `json:"link_key"`
	SourceNodeID     string    `json:"source_node_id"`
	SourceKind       string    `json:"source_kind"`
	SourceIfIndex    string    `json:"source_if_index,omitempty"`
	SourceIfName     string    `json:"source_if_name,omitempty"`
	SourceIfAlias    string    `json:"source_if_alias,omitempty"`
	TargetNodeID     string    `json:"target_node_id"`
	TargetKind       string    `json:"target_kind"`
	TargetIfIndex    string    `json:"target_if_index,omitempty"`
	TargetIfName     string    `json:"target_if_name,omitempty"`
	TargetIfAlias    string    `json:"target_if_alias,omitempty"`
	Protocol         string    `json:"protocol"`
	Bidirectional    bool      `json:"bidirectional"`
	Confidence       string    `json:"confidence"`
	SharedSegment    bool      `json:"shared_segment"`
	IsManual         bool      `json:"is_manual"`
	State            string    `json:"state"`
	SourceOperStatus *int      `json:"source_oper_status,omitempty"`
	TargetOperStatus *int      `json:"target_oper_status,omitempty"`
	RxBps            *float64  `json:"rx_bps,omitempty"`
	TxBps            *float64  `json:"tx_bps,omitempty"`
	SpeedBps         *int64    `json:"speed_bps,omitempty"`
	UtilizationPct   *float64  `json:"utilization_pct,omitempty"`
	FirstSeenAt      time.Time `json:"first_seen_at"`
	LastSeenAt       time.Time `json:"last_seen_at"`
}

// TopologyStats summarizes the current graph state for header KPIs.
type TopologyStats struct {
	TotalNodes         int `json:"total_nodes"`
	ManagedNodes       int `json:"managed_nodes"`
	UnmanagedNodes     int `json:"unmanaged_nodes"`
	OnlineNodes        int `json:"online_nodes"`
	DownNodes          int `json:"down_nodes"`
	TotalLinks         int `json:"total_links"`
	ActiveLinks        int `json:"active_links"`
	StaleLinks         int `json:"stale_links"`
	BidirectionalLinks int `json:"bidirectional_links"`
}

// TopologyGraph is the payload returned by GET /api/topology.
type TopologyGraph struct {
	Nodes           []TopologyNode      `json:"nodes"`
	Edges           []TopologyEdge      `json:"edges"`
	Stats           TopologyStats       `json:"stats"`
	ScanStatus      topology.ScanStatus `json:"scan_status"`
	LayoutUpdatedAt *time.Time          `json:"layout_updated_at,omitempty"`
}

// TargetNeighborsDetail is returned by GET /api/topology/targets/{id}/neighbors.
type TargetNeighborsDetail struct {
	TargetID    string                      `json:"target_id"`
	TargetName  string                      `json:"target_name"`
	Fingerprint *models.DeviceFingerprint   `json:"fingerprint,omitempty"`
	Interfaces  []models.DeviceInterface    `json:"interfaces"`
	Neighbors   []models.DiscoveredNeighbor `json:"neighbors"`
}

// TopologyService composes stored topology state with live metrics and layout data.
type TopologyService struct {
	store   TopologyStore
	scanner TopologyScanner
}

func NewTopologyService(store TopologyStore, scanner TopologyScanner) *TopologyService {
	return &TopologyService{store: store, scanner: scanner}
}

func topologyNodeID(kind, id string) string {
	return kind + ":" + id
}

func (s *TopologyService) Graph(ctx context.Context) (TopologyGraph, error) {
	targets, err := s.store.ListTargets(ctx)
	if err != nil {
		return TopologyGraph{}, err
	}
	fps, err := s.store.ListDeviceFingerprints(ctx)
	if err != nil {
		return TopologyGraph{}, err
	}
	ifaces, err := s.store.ListDeviceInterfaces(ctx, "")
	if err != nil {
		return TopologyGraph{}, err
	}
	neighbors, err := s.store.ListDiscoveredNeighbors(ctx, "")
	if err != nil {
		return TopologyGraph{}, err
	}
	links, err := s.store.ListTopologyLinks(ctx)
	if err != nil {
		return TopologyGraph{}, err
	}
	layout, err := s.store.GetTopologyLayout(ctx, defaultTopologyLayoutScope)
	if err != nil {
		return TopologyGraph{}, err
	}

	// Metrics overlay is best-effort: never block rendering the topology map if
	// latest metrics fail to read.
	latest, merr := s.store.LatestMetrics(ctx, "")
	if merr != nil {
		slog.Warn("topology latest metrics overlay skipped", "err", merr)
	}

	fpByTarget := make(map[string]models.DeviceFingerprint, len(fps))
	for _, fp := range fps {
		fpByTarget[fp.TargetID] = fp
	}
	ifaceByKey := make(map[string]models.DeviceInterface, len(ifaces))
	ifaceCount := make(map[string]int)
	for _, it := range ifaces {
		ifaceByKey[it.TargetID+"\x00"+it.IfIndex] = it
		ifaceCount[it.TargetID]++
	}

	type ifMetric struct {
		oper   *int
		rxBps  *float64
		txBps  *float64
		speed  *int64
		hasHi  bool
	}
	nodeUp := map[string]*float64{}
	nodeRTT := map[string]*float64{}
	nodeCPU := map[string]*float64{}
	nodeMem := map[string]*float64{}
	ifMetrics := map[string]*ifMetric{}

	getIfMetric := func(tid, ifIdx string) *ifMetric {
		k := tid + "\x00" + ifIdx
		m := ifMetrics[k]
		if m == nil {
			m = &ifMetric{}
			ifMetrics[k] = m
		}
		return m
	}

	for _, m := range latest {
		val := m.Value
		switch m.Metric {
		case "icmp.up":
			v := val
			nodeUp[m.TargetID] = &v
		case "icmp.rtt_avg_ms":
			v := val
			nodeRTT[m.TargetID] = &v
		case "hrProcessorLoad":
			v := val
			nodeCPU[m.TargetID] = &v
		case "hrMemoryUsedPct":
			v := val
			nodeMem[m.TargetID] = &v
		case "ifOperStatus", "ifInOctets", "ifOutOctets", "ifSpeed", "ifHighSpeed":
			ifIdx, _ := m.Labels["ifIndex"].(string)
			if ifIdx == "" {
				continue
			}
			im := getIfMetric(m.TargetID, ifIdx)
			switch m.Metric {
			case "ifOperStatus":
				op := int(val)
				im.oper = &op
			case "ifInOctets":
				v := val
				im.rxBps = &v
			case "ifOutOctets":
				v := val
				im.txBps = &v
			case "ifHighSpeed":
				if val > 0 {
					sp := int64(val)
					im.speed = &sp
					im.hasHi = true
				}
			case "ifSpeed":
				if !im.hasHi && val > 0 {
					sp := int64(val)
					im.speed = &sp
				}
			}
		}
	}

	unmanagedMeta := map[string]models.DiscoveredNeighbor{}
	for _, n := range neighbors {
		if n.MatchedTargetID != nil || n.UnmanagedKey == "" {
			continue
		}
		prev, exists := unmanagedMeta[n.UnmanagedKey]
		if !exists {
			unmanagedMeta[n.UnmanagedKey] = n
			continue
		}
		newer, older := n, prev
		if prev.LastSeenAt.After(n.LastSeenAt) {
			newer, older = prev, n
		}
		if newer.RemoteIP == "" {
			newer.RemoteIP = older.RemoteIP
		}
		if newer.RemoteMAC == "" {
			newer.RemoteMAC = older.RemoteMAC
		}
		if newer.RemoteChassisID == "" {
			newer.RemoteChassisID = older.RemoteChassisID
		}
		if newer.RemoteIdentity == "" {
			newer.RemoteIdentity = older.RemoteIdentity
		}
		if newer.RemotePlatform == "" {
			newer.RemotePlatform = older.RemotePlatform
		}
		if newer.RemoteVersion == "" {
			newer.RemoteVersion = older.RemoteVersion
		}
		unmanagedMeta[n.UnmanagedKey] = newer
	}

	connCount := map[string]int{}
	edges := make([]TopologyEdge, 0, len(links))
	var stats TopologyStats

	for _, l := range links {
		srcNodeID := topologyNodeID(l.SourceKind, l.SourceID)
		dstNodeID := topologyNodeID(l.TargetKind, l.TargetID)
		connCount[srcNodeID]++
		connCount[dstNodeID]++

		edge := TopologyEdge{
			ID:            l.ID,
			LinkKey:       l.LinkKey,
			SourceNodeID:  srcNodeID,
			SourceKind:    l.SourceKind,
			SourceIfIndex: l.SourceIfIndex,
			SourceIfName:  l.SourceIfName,
			SourceIfAlias: l.SourceIfAlias,
			TargetNodeID:  dstNodeID,
			TargetKind:    l.TargetKind,
			TargetIfIndex: l.TargetIfIndex,
			TargetIfName:  l.TargetIfName,
			TargetIfAlias: l.TargetIfAlias,
			Protocol:      l.Protocol,
			Bidirectional: l.Bidirectional,
			Confidence:    l.Confidence,
			SharedSegment: l.SharedSegment,
			IsManual:      l.IsManual,
			State:         l.State,
			FirstSeenAt:   l.FirstSeenAt,
			LastSeenAt:    l.LastSeenAt,
		}

		// Source interface metrics/fallback.
		var srcSpeed *int64
		if l.SourceKind == "target" && l.SourceIfIndex != "" {
			if im := ifMetrics[l.SourceID+"\x00"+l.SourceIfIndex]; im != nil {
				edge.SourceOperStatus = im.oper
				edge.RxBps = im.rxBps
				edge.TxBps = im.txBps
				srcSpeed = im.speed
			}
			if inv, ok := ifaceByKey[l.SourceID+"\x00"+l.SourceIfIndex]; ok {
				if edge.SourceOperStatus == nil && inv.OperStatus > 0 {
					op := inv.OperStatus
					edge.SourceOperStatus = &op
				}
				if srcSpeed == nil && inv.SpeedBps > 0 {
					sp := inv.SpeedBps
					srcSpeed = &sp
				}
			}
		}

		// Target interface metrics/fallback.
		var dstSpeed *int64
		if l.TargetKind == "target" && l.TargetIfIndex != "" {
			if im := ifMetrics[l.TargetID+"\x00"+l.TargetIfIndex]; im != nil {
				edge.TargetOperStatus = im.oper
				if edge.RxBps == nil && im.txBps != nil {
					v := *im.txBps
					edge.RxBps = &v
				}
				if edge.TxBps == nil && im.rxBps != nil {
					v := *im.rxBps
					edge.TxBps = &v
				}
				dstSpeed = im.speed
			}
			if inv, ok := ifaceByKey[l.TargetID+"\x00"+l.TargetIfIndex]; ok {
				if edge.TargetOperStatus == nil && inv.OperStatus > 0 {
					op := inv.OperStatus
					edge.TargetOperStatus = &op
				}
				if dstSpeed == nil && inv.SpeedBps > 0 {
					sp := inv.SpeedBps
					dstSpeed = &sp
				}
			}
		}

		edge.SpeedBps = minPositiveSpeed(srcSpeed, dstSpeed)
		if edge.SpeedBps != nil && *edge.SpeedBps > 0 && (edge.RxBps != nil || edge.TxBps != nil) {
			peak := 0.0
			if edge.RxBps != nil && *edge.RxBps > peak {
				peak = *edge.RxBps
			}
			if edge.TxBps != nil && *edge.TxBps > peak {
				peak = *edge.TxBps
			}
			pct := peak / float64(*edge.SpeedBps) * 100
			if pct > 100 {
				pct = 100
			}
			pct = math.Round(pct*10) / 10
			edge.UtilizationPct = &pct
		}

		stats.TotalLinks++
		if l.State == "stale" {
			stats.StaleLinks++
		} else {
			stats.ActiveLinks++
		}
		if l.Bidirectional {
			stats.BidirectionalLinks++
		}
		edges = append(edges, edge)
	}

	nodes := make([]TopologyNode, 0, len(targets)+len(unmanagedMeta))
	targetIDsInGraph := map[string]bool{}
	for _, t := range targets {
		nodeID := topologyNodeID("target", t.ID)
		// Include SNMP targets always, plus any target referenced by a link.
		if t.Kind != models.KindSNMP && connCount[nodeID] == 0 {
			continue
		}
		targetIDsInGraph[t.ID] = true
		fp, hasFP := fpByTarget[t.ID]
		host := targetHostAndProfile(t.Config)

		status := "unknown"
		if up, ok := nodeUp[t.ID]; ok && up != nil {
			if *up == 1 {
				status = "up"
			} else {
				status = "down"
			}
		}
		vendor := host.profile
		if vendor == "" && hasFP && fp.SysObjectID != "" {
			if detected, ok := snmpoid.DetectProfile(fp.SysObjectID); ok {
				vendor = detected
			}
		}

		node := TopologyNode{
			ID:             nodeID,
			Kind:           "target",
			TargetID:       t.ID,
			Name:           t.Name,
			Host:           host.host,
			VendorProfile:  vendor,
			SysName:        fp.SysName,
			MAC:            fp.ChassisID,
			CorporateID:    t.CorporateID,
			Status:         status,
			RTTMs:          nodeRTT[t.ID],
			CPUPct:         nodeCPU[t.ID],
			MemPct:         nodeMem[t.ID],
			InterfaceCount: ifaceCount[t.ID],
			ConnectedCount: connCount[nodeID],
			ScanError:      fp.LastError,
		}
		if hasFP && !fp.ScannedAt.IsZero() {
			ts := fp.ScannedAt
			node.LastScannedAt = &ts
		}
		if pos, ok := layout.Positions[nodeID]; ok {
			p := pos
			node.Position = &p
		}

		stats.ManagedNodes++
		if status == "up" {
			stats.OnlineNodes++
		} else if status == "down" {
			stats.DownNodes++
		}
		nodes = append(nodes, node)
	}

	unmanagedKeys := make([]string, 0, len(unmanagedMeta))
	for k := range unmanagedMeta {
		unmanagedKeys = append(unmanagedKeys, k)
	}
	sort.Strings(unmanagedKeys)
	for _, key := range unmanagedKeys {
		meta := unmanagedMeta[key]
		nodeID := topologyNodeID("unmanaged", key)
		if connCount[nodeID] == 0 {
			continue
		}
		name := strings.TrimSpace(meta.RemoteIdentity)
		if name == "" {
			name = meta.RemoteIP
		}
		if name == "" {
			name = meta.RemoteMAC
		}
		if name == "" {
			name = key
		}
		node := TopologyNode{
			ID:             nodeID,
			Kind:           "unmanaged",
			Name:           name,
			Host:           meta.RemoteIP,
			Platform:       meta.RemotePlatform,
			Version:        meta.RemoteVersion,
			MAC:            meta.RemoteMAC,
			Status:         "unmanaged",
			ConnectedCount: connCount[nodeID],
		}
		if pos, ok := layout.Positions[nodeID]; ok {
			p := pos
			node.Position = &p
		}
		stats.UnmanagedNodes++
		nodes = append(nodes, node)
	}

	stats.TotalNodes = len(nodes)
	var scanStatus topology.ScanStatus
	if s.scanner != nil {
		scanStatus = s.scanner.Status()
	} else {
		scanStatus = topology.ScanStatus{LastErrors: map[string]string{}}
	}
	var layoutUpdated *time.Time
	if !layout.UpdatedAt.IsZero() {
		ts := layout.UpdatedAt
		layoutUpdated = &ts
	}

	return TopologyGraph{
		Nodes:           nodes,
		Edges:           edges,
		Stats:           stats,
		ScanStatus:      scanStatus,
		LayoutUpdatedAt: layoutUpdated,
	}, nil
}

func (s *TopologyService) TriggerScan(ctx context.Context, targetID string) (bool, topology.ScanStatus, error) {
	targetID = strings.TrimSpace(targetID)
	if targetID != "" {
		t, err := s.store.GetTarget(ctx, targetID)
		if err != nil {
			return false, topology.ScanStatus{}, err
		}
		if t.Kind != models.KindSNMP {
			return false, topology.ScanStatus{}, &ValidationError{"scan topologi hanya mendukung device SNMP"}
		}
	}
	if s.scanner == nil {
		return false, topology.ScanStatus{}, &ValidationError{"topology scanner tidak aktif"}
	}
	started, status := s.scanner.TriggerScan(targetID)
	return started, status, nil
}

func (s *TopologyService) ScanStatus() topology.ScanStatus {
	if s.scanner == nil {
		return topology.ScanStatus{LastErrors: map[string]string{}}
	}
	return s.scanner.Status()
}

func (s *TopologyService) TargetNeighbors(ctx context.Context, targetID string) (TargetNeighborsDetail, error) {
	t, err := s.store.GetTarget(ctx, targetID)
	if err != nil {
		return TargetNeighborsDetail{}, err
	}
	var fpPtr *models.DeviceFingerprint
	fp, err := s.store.GetDeviceFingerprint(ctx, targetID)
	if err == nil {
		fpPtr = &fp
	} else if !errors.Is(err, models.ErrNotFound) {
		return TargetNeighborsDetail{}, err
	}
	ifaces, err := s.store.ListDeviceInterfaces(ctx, targetID)
	if err != nil {
		return TargetNeighborsDetail{}, err
	}
	neighbors, err := s.store.ListDiscoveredNeighbors(ctx, targetID)
	if err != nil {
		return TargetNeighborsDetail{}, err
	}
	return TargetNeighborsDetail{
		TargetID:    t.ID,
		TargetName:  t.Name,
		Fingerprint: fpPtr,
		Interfaces:  ifaces,
		Neighbors:   neighbors,
	}, nil
}

func (s *TopologyService) SaveLayout(ctx context.Context, positions map[string]models.TopologyNodePosition, userID *string) (models.TopologyLayout, error) {
	if positions == nil {
		return models.TopologyLayout{}, &ValidationError{"positions wajib diisi"}
	}
	if len(positions) > maxTopologyLayoutNodes {
		return models.TopologyLayout{}, &ValidationError{"jumlah node layout melebihi batas"}
	}
	cleaned := make(map[string]models.TopologyNodePosition, len(positions))
	for k, p := range positions {
		key := strings.TrimSpace(k)
		if key == "" {
			return models.TopologyLayout{}, &ValidationError{"id node layout tidak boleh kosong"}
		}
		if math.IsNaN(p.X) || math.IsInf(p.X, 0) || math.IsNaN(p.Y) || math.IsInf(p.Y, 0) {
			return models.TopologyLayout{}, &ValidationError{"koordinat layout harus berupa angka valid"}
		}
		cleaned[key] = p
	}
	return s.store.SaveTopologyLayout(ctx, defaultTopologyLayoutScope, cleaned, userID)
}

func (s *TopologyService) ResetLayout(ctx context.Context) error {
	return s.store.DeleteTopologyLayout(ctx, defaultTopologyLayoutScope)
}

type targetCfgMeta struct {
	host    string
	profile string
}

func targetHostAndProfile(raw json.RawMessage) targetCfgMeta {
	var cfg struct {
		Host    string `json:"host"`
		Profile string `json:"profile"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &cfg)
	}
	return targetCfgMeta{
		host:    strings.TrimSpace(cfg.Host),
		profile: strings.TrimSpace(cfg.Profile),
	}
}

func minPositiveSpeed(a, b *int64) *int64 {
	var out int64
	if a != nil && *a > 0 {
		out = *a
	}
	if b != nil && *b > 0 && (out == 0 || *b < out) {
		out = *b
	}
	if out == 0 {
		return nil
	}
	return &out
}
