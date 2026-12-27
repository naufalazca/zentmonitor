package topology

import (
	"encoding/json"
	"testing"
	"time"

	"zentmonitor/models"
)

func snmpTarget(id, name, host string) models.Target {
	cfg, _ := json.Marshal(map[string]any{"host": host, "version": "2c", "community": "public"})
	return models.Target{ID: id, Name: name, Kind: models.KindSNMP, Config: cfg, Enabled: true}
}

func TestCorrelateMikroTikMACAndBidirectionalMerge(t *testing.T) {
	now := time.Now()
	targets := []models.Target{
		snmpTarget("r1", "CORE-01", "10.0.0.1"),
		snmpTarget("r2", "DIST-01", "10.0.0.2"),
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "r1", IfIndex: "1", Name: "sfp1", Alias: "To DIST", IfType: 6, OperStatus: 1, MACAddress: "aa:00:00:00:01:01"},
		{TargetID: "r2", IfIndex: "2", Name: "sfp2", Alias: "To CORE", IfType: 6, OperStatus: 1, MACAddress: "bb:00:00:00:02:02"},
	}
	// Neither MikroTik observation provides RemotePortID; correlation must
	// resolve both interface indexes via exact ifPhysAddress MAC matching.
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "sfp1", Protocol: ProtocolMikroTik, RemoteMAC: "bb:00:00:00:02:02", RemoteIdentity: "DIST-01", State: "active", FirstSeenAt: now, LastSeenAt: now},
		{ID: "n2", SourceTargetID: "r2", LocalIfIndex: "2", LocalIfName: "sfp2", Protocol: ProtocolMikroTik, RemoteMAC: "aa:00:00:00:01:01", RemoteIdentity: "CORE-01", State: "active", FirstSeenAt: now, LastSeenAt: now},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	if len(res.Links) != 1 {
		t.Fatalf("got %d links, want 1 merged bidirectional link: %+v", len(res.Links), res.Links)
	}
	l := res.Links[0]
	if !l.Bidirectional {
		t.Error("expected bidirectional=true")
	}
	if l.Confidence != "high" {
		t.Errorf("confidence=%q want high", l.Confidence)
	}
	if l.SourceIfName != "sfp1" || l.TargetIfName != "sfp2" {
		t.Errorf("ports=(%q,%q) want (sfp1,sfp2)", l.SourceIfName, l.TargetIfName)
	}
	if l.SourceIfAlias != "To DIST" || l.TargetIfAlias != "To CORE" {
		t.Errorf("aliases=(%q,%q) want (To DIST,To CORE)", l.SourceIfAlias, l.TargetIfAlias)
	}
}

func TestCorrelateMikroTikBridgeDuplicateMACTieBreaker(t *testing.T) {
	targets := []models.Target{
		snmpTarget("r1", "CORE-01", "10.0.0.1"),
		snmpTarget("r2", "DIST-01", "10.0.0.2"),
	}
	// MikroTik bridge and vlan inherit the MAC of physical ether2.
	ifaces := []models.DeviceInterface{
		{TargetID: "r1", IfIndex: "1", Name: "sfp1", IfType: 6, OperStatus: 1, MACAddress: "aa:00:00:00:00:01"},
		{TargetID: "r2", IfIndex: "1", Name: "bridge1", IfType: 209, OperStatus: 1, MACAddress: "bb:00:00:00:00:02"},
		{TargetID: "r2", IfIndex: "5", Name: "vlan100", IfType: 135, OperStatus: 1, MACAddress: "bb:00:00:00:00:02"},
		{TargetID: "r2", IfIndex: "3", Name: "ether2", IfType: 6, OperStatus: 1, MACAddress: "bb:00:00:00:00:02"},
	}
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "sfp1", Protocol: ProtocolMikroTik, RemoteMAC: "bb:00:00:00:00:02", State: "active"},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	if len(res.MatchUpdates) != 1 {
		t.Fatalf("updates=%d want 1", len(res.MatchUpdates))
	}
	if res.MatchUpdates[0].MatchedIfIndex != "3" {
		t.Errorf("matched_if_index=%q want 3 (physical ether2)", res.MatchUpdates[0].MatchedIfIndex)
	}
}

func TestCorrelateChassisMACAndCiscoPortAbbreviation(t *testing.T) {
	targets := []models.Target{
		snmpTarget("sw1", "SW-A", "10.1.0.1"),
		snmpTarget("sw2", "SW-B", "10.1.0.2"),
	}
	fps := []models.DeviceFingerprint{
		{TargetID: "sw2", SysName: "SW-B", ChassisID: "cc:00:00:00:00:02"},
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "sw1", IfIndex: "101", Name: "GigabitEthernet0/1", IfType: 6, OperStatus: 1},
		{TargetID: "sw2", IfIndex: "201", Name: "GigabitEthernet0/2", IfType: 6, OperStatus: 1},
	}
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "sw1", LocalIfIndex: "101", LocalIfName: "GigabitEthernet0/1", Protocol: ProtocolLLDP, RemoteChassisID: "cc:00:00:00:00:02", RemotePortID: "Gi0/2", State: "active"},
	}

	res := Correlate(targets, fps, ifaces, neighbors)
	if len(res.MatchUpdates) != 1 {
		t.Fatalf("updates=%d want 1", len(res.MatchUpdates))
	}
	u := res.MatchUpdates[0]
	if u.MatchMethod != "chassis_mac" || u.MatchedIfIndex != "201" {
		t.Errorf("got method=%q if=%q, want chassis_mac / 201", u.MatchMethod, u.MatchedIfIndex)
	}
}

func TestCorrelateAnyIPMatchViaP2PAddress(t *testing.T) {
	targets := []models.Target{
		snmpTarget("r1", "R1", "10.99.0.1"),
		snmpTarget("r2", "R2", "10.99.0.2"),
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "r1", IfIndex: "1", Name: "ether1", IPAddresses: []string{"172.16.10.1"}},
		{TargetID: "r2", IfIndex: "4", Name: "ether4", IPAddresses: []string{"172.16.10.2"}},
	}
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "ether1", Protocol: ProtocolCDP, RemoteIP: "172.16.10.2", State: "active"},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	u := res.MatchUpdates[0]
	if u.MatchMethod != "ip" || u.MatchedTargetID == nil || *u.MatchedTargetID != "r2" || u.MatchedIfIndex != "4" {
		t.Fatalf("unexpected match: %+v", u)
	}
}

func TestCorrelateSysNameFallbackAndAmbiguousRejection(t *testing.T) {
	targets := []models.Target{
		snmpTarget("r1", "CORE", "10.0.0.1"),
		snmpTarget("r2", "UNIQUE-PEER", "10.0.0.2"),
		snmpTarget("r3", "DUP", "10.0.0.3"),
		snmpTarget("r4", "DUP", "10.0.0.4"),
	}
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "ether1", Protocol: ProtocolMikroTik, RemoteIdentity: "unique-peer", State: "active"},
		{ID: "n2", SourceTargetID: "r1", LocalIfIndex: "2", LocalIfName: "ether2", Protocol: ProtocolMikroTik, RemoteIdentity: "dup", State: "active"},
	}

	res := Correlate(targets, nil, nil, neighbors)
	byID := map[string]models.NeighborMatchUpdate{}
	for _, u := range res.MatchUpdates {
		byID[u.ID] = u
	}
	if byID["n1"].MatchMethod != "sysname" || byID["n1"].Confidence != "medium" {
		t.Errorf("n1 unexpected: %+v", byID["n1"])
	}
	if byID["n2"].MatchMethod != "unmatched" || byID["n2"].MatchedTargetID != nil {
		t.Errorf("ambiguous sysName must remain unmatched, got %+v", byID["n2"])
	}
}

func TestCorrelateAsymmetricReverseMerge(t *testing.T) {
	targets := []models.Target{
		snmpTarget("a", "A", "10.0.0.1"),
		snmpTarget("b", "B", "10.0.0.2"),
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "a", IfIndex: "1", Name: "sfp1"},
		{TargetID: "b", IfIndex: "2", Name: "sfp2"},
	}
	// A->B knows both ports via LLDP; B->A only knows its own local port via IP.
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "a", LocalIfIndex: "1", LocalIfName: "sfp1", Protocol: ProtocolLLDP, RemoteIP: "10.0.0.2", RemotePortID: "sfp2", State: "active"},
		{ID: "n2", SourceTargetID: "b", LocalIfIndex: "2", LocalIfName: "sfp2", Protocol: ProtocolMikroTik, RemoteIP: "10.0.0.1", State: "active"},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	if len(res.Links) != 1 {
		t.Fatalf("got %d links, want 1 merged link: %+v", len(res.Links), res.Links)
	}
	if !res.Links[0].Bidirectional || res.Links[0].Protocol != ProtocolLLDP {
		t.Errorf("unexpected link: %+v", res.Links[0])
	}
}

func TestCorrelateParallelLAGLinksPreserved(t *testing.T) {
	targets := []models.Target{
		snmpTarget("r1", "R1", "10.0.0.1"),
		snmpTarget("r2", "R2", "10.0.0.2"),
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "r1", IfIndex: "1", Name: "sfp1", IfType: 6, MACAddress: "aa:00:00:00:01:01"},
		{TargetID: "r1", IfIndex: "2", Name: "sfp2", IfType: 6, MACAddress: "aa:00:00:00:01:02"},
		{TargetID: "r2", IfIndex: "1", Name: "sfp1", IfType: 6, MACAddress: "bb:00:00:00:02:01"},
		{TargetID: "r2", IfIndex: "2", Name: "sfp2", IfType: 6, MACAddress: "bb:00:00:00:02:02"},
	}
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "sfp1", Protocol: ProtocolMikroTik, RemoteMAC: "bb:00:00:00:02:01", State: "active"},
		{ID: "n2", SourceTargetID: "r1", LocalIfIndex: "2", LocalIfName: "sfp2", Protocol: ProtocolMikroTik, RemoteMAC: "bb:00:00:00:02:02", State: "active"},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	if len(res.Links) != 2 {
		t.Fatalf("got %d links, want 2 parallel links: %+v", len(res.Links), res.Links)
	}
}

func TestCorrelateSharedL2SegmentAndGlobalUnmanagedDedup(t *testing.T) {
	targets := []models.Target{
		snmpTarget("r1", "R1", "10.0.0.1"),
		snmpTarget("r2", "R2", "10.0.0.2"),
	}
	neighbors := []models.DiscoveredNeighbor{
		{ID: "n1", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "ether1", Protocol: ProtocolLLDP, RemoteMAC: "de:ad:be:ef:00:01", RemoteIdentity: "SW-UNMANAGED", State: "active"},
		{ID: "n2", SourceTargetID: "r1", LocalIfIndex: "1", LocalIfName: "ether1", Protocol: ProtocolLLDP, RemoteMAC: "de:ad:be:ef:00:02", RemoteIdentity: "AP-01", State: "active"},
		{ID: "n3", SourceTargetID: "r2", LocalIfIndex: "5", LocalIfName: "ether5", Protocol: ProtocolMikroTik, RemoteMAC: "de:ad:be:ef:00:01", RemoteIdentity: "SW-UNMANAGED", State: "stale"},
	}

	res := Correlate(targets, nil, nil, neighbors)
	if len(res.Links) != 3 {
		t.Fatalf("got %d links, want 3", len(res.Links))
	}

	unmanagedKeys := map[string]int{}
	for _, u := range res.MatchUpdates {
		unmanagedKeys[u.UnmanagedKey]++
	}
	if unmanagedKeys["mac:de:ad:be:ef:00:01"] != 2 {
		t.Errorf("expected SW-UNMANAGED deduplicated across r1 and r2, got %+v", unmanagedKeys)
	}

	staleCount := 0
	sharedCount := 0
	for _, l := range res.Links {
		if l.State == "stale" {
			staleCount++
		}
		if l.SharedSegment {
			sharedCount++
		}
	}
	if staleCount != 1 {
		t.Errorf("staleCount=%d want 1", staleCount)
	}
	if sharedCount != 2 {
		t.Errorf("sharedCount=%d want 2 (both links on r1 ether1)", sharedCount)
	}
}

func TestCorrelateDeduplicatesTrunkAndVLANSameNeighbor(t *testing.T) {
	now := time.Now()
	earlier := now.Add(-10 * time.Minute)
	later := now.Add(5 * time.Minute)
	targets := []models.Target{
		snmpTarget("r1", "CORE-01", "10.0.0.1"),
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "r1", IfIndex: "2", Name: "e2 | SFP+1", IfType: 6, OperStatus: 1},
		{TargetID: "r1", IfIndex: "200", Name: "2988 - Iforte", IfType: 135, OperStatus: 1},
	}
	neighbors := []models.DiscoveredNeighbor{
		{
			ID: "n-lldp", SourceTargetID: "r1", LocalIfIndex: "2", LocalIfName: "e2 | SFP+1",
			Protocol: ProtocolLLDP, RemoteMAC: "d0:ea:11:08:fe:80", RemoteIdentity: "RO-SMD-NARA",
			RemotePortID: "ether1", State: "active", FirstSeenAt: now, LastSeenAt: now,
		},
		{
			ID: "n-mndp", SourceTargetID: "r1", LocalIfIndex: "200", LocalIfName: "2988 - Iforte",
			Protocol: ProtocolMikroTik, RemoteMAC: "d0:ea:11:08:fe:80", RemoteIdentity: "RO-SMD-NARA",
			State: "active", FirstSeenAt: earlier, LastSeenAt: later,
		},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	if len(res.Links) != 1 {
		t.Fatalf("got %d links, want 1 deduplicated link: %+v", len(res.Links), res.Links)
	}
	l := res.Links[0]
	if l.Protocol != ProtocolLLDP || l.SourceIfName != "e2 | SFP+1" || l.TargetIfName != "ether1" {
		t.Errorf("unexpected winning link: %+v", l)
	}
	if !l.FirstSeenAt.Equal(earlier) || !l.LastSeenAt.Equal(later) {
		t.Errorf("expected merged timestamps (%v, %v), got (%v, %v)", earlier, later, l.FirstSeenAt, l.LastSeenAt)
	}
}

func TestCorrelateDeduplicatesManagedPhysicalAndVLAN(t *testing.T) {
	now := time.Now()
	targets := []models.Target{
		snmpTarget("r1", "CORE-01", "10.0.0.1"),
		snmpTarget("r2", "DIST-01", "10.0.0.2"),
	}
	ifaces := []models.DeviceInterface{
		{TargetID: "r1", IfIndex: "2", Name: "sfp-sfpplus1", IfType: 6, OperStatus: 1, MACAddress: "aa:00:00:00:01:02"},
		{TargetID: "r1", IfIndex: "200", Name: "vlan100", IfType: 135, OperStatus: 1, MACAddress: "aa:00:00:00:01:02"},
		{TargetID: "r2", IfIndex: "3", Name: "sfp-sfpplus2", IfType: 6, OperStatus: 1, MACAddress: "bb:00:00:00:02:03"},
		{TargetID: "r2", IfIndex: "300", Name: "vlan100", IfType: 135, OperStatus: 1, MACAddress: "bb:00:00:00:02:03"},
	}
	neighbors := []models.DiscoveredNeighbor{
		{
			ID: "n-phys", SourceTargetID: "r1", LocalIfIndex: "2", LocalIfName: "sfp-sfpplus1",
			Protocol: ProtocolLLDP, RemoteMAC: "bb:00:00:00:02:03", RemotePortID: "sfp-sfpplus2",
			State: "active", FirstSeenAt: now, LastSeenAt: now,
		},
		{
			ID: "n-vlan", SourceTargetID: "r1", LocalIfIndex: "200", LocalIfName: "vlan100",
			Protocol: ProtocolMikroTik, RemoteMAC: "bb:00:00:00:02:03",
			State: "active", FirstSeenAt: now, LastSeenAt: now,
		},
	}

	res := Correlate(targets, nil, ifaces, neighbors)
	if len(res.Links) != 1 {
		t.Fatalf("got %d links, want 1 physical link: %+v", len(res.Links), res.Links)
	}
	if res.Links[0].SourceIfIndex != "2" || res.Links[0].TargetIfIndex != "3" {
		t.Errorf("expected physical ports (2,3), got (%s,%s)", res.Links[0].SourceIfIndex, res.Links[0].TargetIfIndex)
	}
}
