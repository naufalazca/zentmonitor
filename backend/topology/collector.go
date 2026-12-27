// Package topology discovers L2/L3 device neighbors via SNMP (LLDP-MIB,
// MikroTik mtxrNeighborTable, and Cisco CDP-MIB), correlates observations
// across monitored targets into canonical interface-to-interface links, and
// runs periodic plus on-demand topology scans outside the main metric poller.
package topology

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gosnmp/gosnmp"

	"zentmonitor/models"
)

const (
	ProtocolLLDP     = "lldp"
	ProtocolCDP      = "cdp"
	ProtocolMikroTik = "mikrotik"

	snmpRequestTimeout = 5 * time.Second
)

// RawNeighbor is a decoded protocol observation before same-port merging.
type RawNeighbor struct {
	LocalIfIndex    string
	LocalIfName     string
	Protocol        string
	RemoteIP        string
	RemoteMAC       string
	RemoteChassisID string
	RemoteIdentity  string
	RemotePlatform  string
	RemoteVersion   string
	RemotePortID    string
	RemotePortDesc  string
}

// ScanOutput is the complete SNMP snapshot collected for one target.
type ScanOutput struct {
	Fingerprint models.DeviceFingerprint
	Interfaces  []models.DeviceInterface
	Neighbors   []models.DiscoveredNeighbor
}

// Collector probes a single SNMP target for identity, interfaces, and neighbors.
type Collector interface {
	ScanTarget(ctx context.Context, t models.Target) (ScanOutput, error)
}

type targetSNMPConfig struct {
	Host      string `json:"host"`
	Port      uint16 `json:"port"`
	Version   string `json:"version"`
	Community string `json:"community"`
}

// SNMPCollector reads self-fingerprints and multi-protocol neighbor tables using
// each target's existing SNMP configuration.
type SNMPCollector struct{}

func (SNMPCollector) ScanTarget(ctx context.Context, t models.Target) (ScanOutput, error) {
	var cfg targetSNMPConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		return ScanOutput{}, fmt.Errorf("snmp config: %w", err)
	}
	cfg.Host = strings.TrimSpace(cfg.Host)
	if cfg.Host == "" {
		return ScanOutput{}, fmt.Errorf("snmp config: host required")
	}
	if cfg.Port == 0 {
		cfg.Port = 161
	}
	if cfg.Community == "" {
		cfg.Community = "public"
	}
	version, err := parseSNMPVersion(cfg.Version)
	if err != nil {
		return ScanOutput{}, err
	}

	params := &gosnmp.GoSNMP{
		Target:    cfg.Host,
		Port:      cfg.Port,
		Community: cfg.Community,
		Version:   version,
		Timeout:   snmpRequestTimeout,
		Retries:   1,
		MaxOids:   gosnmp.MaxOids,
	}
	if err := params.Connect(); err != nil {
		return ScanOutput{}, fmt.Errorf("snmp connect: %w", err)
	}
	defer params.Conn.Close()

	if err := ctx.Err(); err != nil {
		return ScanOutput{}, err
	}

	fp, err := collectFingerprint(params, t.ID)
	if err != nil {
		return ScanOutput{}, err
	}
	ifaces, err := collectDeviceInterfaces(params, t.ID)
	if err != nil {
		return ScanOutput{}, err
	}

	var allObs []models.DiscoveredNeighbor
	allObs = append(allObs, collectLLDPNeighbors(params, t.ID, ifaces)...)
	allObs = append(allObs, collectMikroTikNeighbors(params, t.ID, ifaces)...)
	allObs = append(allObs, collectCDPNeighbors(params, t.ID, ifaces)...)

	merged := MergeSamePortObservations(allObs)
	for i := range merged {
		merged[i].SourceTargetID = t.ID
		merged[i].ObservationKey = BuildObservationKey(
			merged[i].LocalIfIndex,
			merged[i].RemoteMAC,
			merged[i].RemoteIP,
			merged[i].RemoteChassisID,
			merged[i].RemoteIdentity,
			merged[i].RemotePortID,
		)
	}

	return ScanOutput{
		Fingerprint: fp,
		Interfaces:  ifaces,
		Neighbors:   merged,
	}, nil
}

func parseSNMPVersion(v string) (gosnmp.SnmpVersion, error) {
	switch strings.TrimSpace(v) {
	case "", "2c":
		return gosnmp.Version2c, nil
	case "1":
		return gosnmp.Version1, nil
	case "3":
		return 0, fmt.Errorf("snmp v3 belum didukung")
	default:
		return 0, fmt.Errorf("snmp version tidak dikenal: %q", v)
	}
}

func collectFingerprint(params *gosnmp.GoSNMP, targetID string) (models.DeviceFingerprint, error) {
	fp := models.DeviceFingerprint{TargetID: targetID}
	oids := []string{
		"1.3.6.1.2.1.1.1.0", // sysDescr
		"1.3.6.1.2.1.1.2.0", // sysObjectID
		"1.3.6.1.2.1.1.5.0", // sysName
	}
	pkt, err := params.Get(oids)
	if err != nil {
		return fp, fmt.Errorf("snmp get identity: %w", err)
	}
	for _, pdu := range pkt.Variables {
		name := strings.TrimPrefix(pdu.Name, ".")
		switch name {
		case oids[0]:
			fp.SysDescr = asText(pdu.Value)
		case oids[1]:
			s := asText(pdu.Value)
			fp.SysObjectID = strings.Trim(s, ".")
		case oids[2]:
			fp.SysName = asText(pdu.Value)
		}
	}
	// lldpLocChassisId is best-effort: devices without LLDP-MIB simply stay empty.
	if lpkt, err := params.Get([]string{"1.0.8802.1.1.2.1.3.2.0"}); err == nil && len(lpkt.Variables) > 0 {
		pdu := lpkt.Variables[0]
		if !isMissingPDU(pdu) {
			if mac := NormalizeMAC(pdu.Value); mac != "" {
				fp.ChassisID = mac
			}
		}
	}
	return fp, nil
}

func collectDeviceInterfaces(params *gosnmp.GoSNMP, targetID string) ([]models.DeviceInterface, error) {
	descr := map[string]string{}
	names := map[string]string{}
	aliases := map[string]string{}
	types := map[string]int{}
	speeds := map[string]int64{}
	opers := map[string]int{}
	macs := map[string]string{}
	ipsByIf := map[string][]string{}

	if err := walkIndexed(params, "1.3.6.1.2.1.2.2.1.2", func(idx string, pdu gosnmp.SnmpPDU) {
		if s := asText(pdu.Value); s != "" {
			descr[idx] = s
		}
	}); err != nil {
		return nil, fmt.Errorf("snmp walk ifDescr: %w", err)
	}
	_ = walkIndexed(params, "1.3.6.1.2.1.2.2.1.3", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok {
			types[idx] = int(v)
		}
	})
	_ = walkIndexed(params, "1.3.6.1.2.1.2.2.1.5", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok && v > 0 {
			speeds[idx] = v
		}
	})
	_ = walkIndexed(params, "1.3.6.1.2.1.2.2.1.6", func(idx string, pdu gosnmp.SnmpPDU) {
		if m := NormalizeMAC(pdu.Value); m != "" {
			macs[idx] = m
		}
	})
	_ = walkIndexed(params, "1.3.6.1.2.1.2.2.1.8", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok {
			opers[idx] = int(v)
		}
	})
	_ = walkIndexed(params, "1.3.6.1.2.1.31.1.1.1.1", func(idx string, pdu gosnmp.SnmpPDU) {
		if s := asText(pdu.Value); s != "" {
			names[idx] = s
		}
	})
	_ = walkIndexed(params, "1.3.6.1.2.1.31.1.1.1.15", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok && v > 0 {
			speeds[idx] = v * 1_000_000
		}
	})
	_ = walkIndexed(params, "1.3.6.1.2.1.31.1.1.1.18", func(idx string, pdu gosnmp.SnmpPDU) {
		if s := asText(pdu.Value); s != "" {
			aliases[idx] = s
		}
	})

	// ipAdEntIfIndex maps suffix <a.b.c.d> -> ifIndex in a single walk.
	_ = walkIndexed(params, "1.3.6.1.2.1.4.20.1.2", func(ipSuffix string, pdu gosnmp.SnmpPDU) {
		ip := ParseIPv4(ipSuffix)
		if ip == "" {
			return
		}
		v, ok := asInt64(pdu.Value)
		if !ok || v <= 0 {
			return
		}
		ifIdx := strconv.FormatInt(v, 10)
		ipsByIf[ifIdx] = appendUnique(ipsByIf[ifIdx], ip)
	})

	idxSet := make(map[string]struct{}, len(descr)+len(names))
	for idx := range descr {
		idxSet[idx] = struct{}{}
	}
	for idx := range names {
		idxSet[idx] = struct{}{}
	}
	idxs := make([]string, 0, len(idxSet))
	for idx := range idxSet {
		idxs = append(idxs, idx)
	}
	sort.Slice(idxs, func(i, j int) bool {
		a, errA := strconv.Atoi(idxs[i])
		b, errB := strconv.Atoi(idxs[j])
		if errA == nil && errB == nil {
			return a < b
		}
		return idxs[i] < idxs[j]
	})

	out := make([]models.DeviceInterface, 0, len(idxs))
	for _, idx := range idxs {
		name := names[idx]
		if name == "" {
			name = descr[idx]
		}
		if name == "" {
			name = "if" + idx
		}
		ips := ipsByIf[idx]
		if ips == nil {
			ips = []string{}
		} else {
			sort.Strings(ips)
		}
		out = append(out, models.DeviceInterface{
			TargetID:    targetID,
			IfIndex:     idx,
			Name:        name,
			Descr:       descr[idx],
			Alias:       aliases[idx],
			IfType:      types[idx],
			SpeedBps:    speeds[idx],
			OperStatus:  opers[idx],
			MACAddress:  macs[idx],
			IPAddresses: ips,
		})
	}
	return out, nil
}

func collectLLDPNeighbors(params *gosnmp.GoSNMP, targetID string, ifaces []models.DeviceInterface) []models.DiscoveredNeighbor {
	locPortSubtype := map[string]int64{}
	locPortIDRaw := map[string]any{}
	locPortDesc := map[string]string{}
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.3.7.1.2", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok {
			locPortSubtype[idx] = v
		}
	})
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.3.7.1.3", func(idx string, pdu gosnmp.SnmpPDU) {
		locPortIDRaw[idx] = pdu.Value
	})
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.3.7.1.4", func(idx string, pdu gosnmp.SnmpPDU) {
		locPortDesc[idx] = asText(pdu.Value)
	})
	locPortID := make(map[string]string, len(locPortIDRaw))
	for idx, raw := range locPortIDRaw {
		locPortID[idx] = decodeLLDPPortID(locPortSubtype[idx], raw)
	}

	remChassisSubtype := map[string]int64{}
	remChassisRaw := map[string]any{}
	remPortSubtype := map[string]int64{}
	remPortIDRaw := map[string]any{}
	remPortDesc := map[string]string{}
	remSysName := map[string]string{}
	remSysDesc := map[string]string{}

	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.5", func(key string, pdu gosnmp.SnmpPDU) {
		remChassisRaw[key] = pdu.Value
	})
	if len(remChassisRaw) == 0 {
		// Also check if sysName table exists even when chassisId column is skipped.
		_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.9", func(key string, pdu gosnmp.SnmpPDU) {
			remSysName[key] = asText(pdu.Value)
		})
		if len(remSysName) == 0 {
			return nil
		}
	} else {
		_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.9", func(key string, pdu gosnmp.SnmpPDU) {
			remSysName[key] = asText(pdu.Value)
		})
	}
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.4", func(key string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok {
			remChassisSubtype[key] = v
		}
	})
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.6", func(key string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok {
			remPortSubtype[key] = v
		}
	})
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.7", func(key string, pdu gosnmp.SnmpPDU) {
		remPortIDRaw[key] = pdu.Value
	})
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.8", func(key string, pdu gosnmp.SnmpPDU) {
		remPortDesc[key] = asText(pdu.Value)
	})
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.1.1.10", func(key string, pdu gosnmp.SnmpPDU) {
		remSysDesc[key] = asText(pdu.Value)
	})

	remIP := map[string]string{}
	_ = walkIndexed(params, "1.0.8802.1.1.2.1.4.2.1.3", func(suffix string, _ gosnmp.SnmpPDU) {
		if entryKey, ip, ok := ParseLLDPManAddrSuffix(suffix); ok {
			if remIP[entryKey] == "" {
				remIP[entryKey] = ip
			}
		}
	})

	keys := map[string]struct{}{}
	for k := range remChassisRaw {
		keys[k] = struct{}{}
	}
	for k := range remSysName {
		keys[k] = struct{}{}
	}
	out := make([]models.DiscoveredNeighbor, 0, len(keys))
	for key := range keys {
		parts := strings.Split(key, ".")
		if len(parts) < 3 {
			continue
		}
		locPortNum := parts[1]
		ifIdx, ifName := ResolveLLDPLocalPort(locPortNum, locPortID[locPortNum], locPortDesc[locPortNum], ifaces)

		chassis := decodeLLDPChassisID(remChassisSubtype[key], remChassisRaw[key])
		portID := decodeLLDPPortID(remPortSubtype[key], remPortIDRaw[key])
		remMAC := NormalizeMAC(chassis)
		out = append(out, models.DiscoveredNeighbor{
			SourceTargetID:  targetID,
			LocalIfIndex:    ifIdx,
			LocalIfName:     ifName,
			Protocol:        ProtocolLLDP,
			RemoteIP:        remIP[key],
			RemoteMAC:       remMAC,
			RemoteChassisID: chassis,
			RemoteIdentity:  remSysName[key],
			RemotePlatform:  remSysDesc[key],
			RemotePortID:    portID,
			RemotePortDesc:  remPortDesc[key],
		})
	}
	return out
}

func collectMikroTikNeighbors(params *gosnmp.GoSNMP, targetID string, ifaces []models.DeviceInterface) []models.DiscoveredNeighbor {
	const base = "1.3.6.1.4.1.14988.1.1.11.1.1"
	ips := map[string]string{}
	macs := map[string]string{}
	versions := map[string]string{}
	platforms := map[string]string{}
	identities := map[string]string{}
	ifIDs := map[string]string{}

	_ = walkIndexed(params, base+".2", func(idx string, pdu gosnmp.SnmpPDU) {
		if ip := ParseIPv4(pdu.Value); ip != "" {
			ips[idx] = ip
		}
	})
	_ = walkIndexed(params, base+".3", func(idx string, pdu gosnmp.SnmpPDU) {
		if mac := NormalizeMAC(pdu.Value); mac != "" {
			macs[idx] = mac
		}
	})
	_ = walkIndexed(params, base+".4", func(idx string, pdu gosnmp.SnmpPDU) {
		versions[idx] = asText(pdu.Value)
	})
	_ = walkIndexed(params, base+".5", func(idx string, pdu gosnmp.SnmpPDU) {
		platforms[idx] = asText(pdu.Value)
	})
	_ = walkIndexed(params, base+".6", func(idx string, pdu gosnmp.SnmpPDU) {
		identities[idx] = asText(pdu.Value)
	})
	_ = walkIndexed(params, base+".8", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok && v > 0 {
			ifIDs[idx] = strconv.FormatInt(v, 10)
		}
	})

	if len(ips) == 0 && len(macs) == 0 && len(identities) == 0 {
		return nil
	}
	ifMap := indexInterfacesByID(ifaces)
	idxs := map[string]struct{}{}
	for k := range ips {
		idxs[k] = struct{}{}
	}
	for k := range macs {
		idxs[k] = struct{}{}
	}
	for k := range identities {
		idxs[k] = struct{}{}
	}

	out := make([]models.DiscoveredNeighbor, 0, len(idxs))
	for idx := range idxs {
		locIdx := ifIDs[idx]
		locName := ""
		if iface, ok := ifMap[locIdx]; ok {
			locName = iface.Name
		} else if locIdx != "" {
			locName = "if" + locIdx
		} else {
			locIdx = "0"
			locName = "unknown"
		}
		if ips[idx] == "" && macs[idx] == "" && identities[idx] == "" {
			continue
		}
		out = append(out, models.DiscoveredNeighbor{
			SourceTargetID: targetID,
			LocalIfIndex:   locIdx,
			LocalIfName:    locName,
			Protocol:       ProtocolMikroTik,
			RemoteIP:       ips[idx],
			RemoteMAC:      macs[idx],
			RemoteIdentity: identities[idx],
			RemotePlatform: platforms[idx],
			RemoteVersion:  versions[idx],
		})
	}
	return out
}

func collectCDPNeighbors(params *gosnmp.GoSNMP, targetID string, ifaces []models.DeviceInterface) []models.DiscoveredNeighbor {
	const base = "1.3.6.1.4.1.9.9.23.1.2.1.1"
	addrTypes := map[string]int64{}
	addrs := map[string]any{}
	versions := map[string]string{}
	devIDs := map[string]string{}
	devPorts := map[string]string{}
	platforms := map[string]string{}

	_ = walkIndexed(params, base+".6", func(key string, pdu gosnmp.SnmpPDU) {
		devIDs[key] = asText(pdu.Value)
	})
	if len(devIDs) == 0 {
		return nil
	}
	_ = walkIndexed(params, base+".3", func(key string, pdu gosnmp.SnmpPDU) {
		if v, ok := asInt64(pdu.Value); ok {
			addrTypes[key] = v
		}
	})
	_ = walkIndexed(params, base+".4", func(key string, pdu gosnmp.SnmpPDU) {
		addrs[key] = pdu.Value
	})
	_ = walkIndexed(params, base+".5", func(key string, pdu gosnmp.SnmpPDU) {
		versions[key] = asText(pdu.Value)
	})
	_ = walkIndexed(params, base+".7", func(key string, pdu gosnmp.SnmpPDU) {
		devPorts[key] = asText(pdu.Value)
	})
	_ = walkIndexed(params, base+".8", func(key string, pdu gosnmp.SnmpPDU) {
		platforms[key] = asText(pdu.Value)
	})

	ifMap := indexInterfacesByID(ifaces)
	out := make([]models.DiscoveredNeighbor, 0, len(devIDs))
	for key, devID := range devIDs {
		locIdx, _, _ := strings.Cut(key, ".")
		locName := ""
		if iface, ok := ifMap[locIdx]; ok {
			locName = iface.Name
		} else if locIdx != "" {
			locName = "if" + locIdx
		}
		var remIP string
		if addrTypes[key] == 1 || addrTypes[key] == 0 {
			remIP = ParseIPv4(addrs[key])
		}
		out = append(out, models.DiscoveredNeighbor{
			SourceTargetID: targetID,
			LocalIfIndex:   locIdx,
			LocalIfName:    locName,
			Protocol:       ProtocolCDP,
			RemoteIP:       remIP,
			RemoteIdentity: devID,
			RemotePlatform: platforms[key],
			RemoteVersion:  versions[key],
			RemotePortID:   devPorts[key],
		})
	}
	return out
}

// NormalizeMAC converts raw 6-byte values or formatted MAC strings into
// lowercase colon-separated aa:bb:cc:dd:ee:ff. Returns "" for invalid,
// all-zero, or broadcast addresses.
func NormalizeMAC(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case []byte:
		if len(x) == 6 {
			return formatMACBytes(x)
		}
		return normalizeMACString(string(x))
	case string:
		if len(x) == 6 && !isPrintableMACText(x) {
			return formatMACBytes([]byte(x))
		}
		return normalizeMACString(x)
	default:
		return ""
	}
}

func isPrintableMACText(s string) bool {
	for _, r := range s {
		if r > 127 || !unicode.IsPrint(r) {
			return false
		}
	}
	return true
}

func formatMACBytes(b []byte) string {
	if len(b) != 6 {
		return ""
	}
	if bytes.Equal(b, []byte{0, 0, 0, 0, 0, 0}) || bytes.Equal(b, []byte{0xff, 0xff, 0xff, 0xff, 0xff, 0xff}) {
		return ""
	}
	var parts [6]string
	for i := 0; i < 6; i++ {
		parts[i] = fmt.Sprintf("%02x", b[i])
	}
	return strings.Join(parts[:], ":")
}

func normalizeMACString(s string) string {
	s = strings.TrimSpace(strings.ToLower(s))
	if s == "" {
		return ""
	}
	var cleaned strings.Builder
	for _, r := range s {
		switch {
		case (r >= '0' && r <= '9') || (r >= 'a' && r <= 'f'):
			cleaned.WriteRune(r)
		case r == ':' || r == '-' || r == '.' || r == ' ':
			continue
		default:
			return ""
		}
	}
	hexStr := cleaned.String()
	if len(hexStr) != 12 {
		return ""
	}
	b, err := hex.DecodeString(hexStr)
	if err != nil {
		return ""
	}
	return formatMACBytes(b)
}

// ParseIPv4 decodes 4-byte binary slices, net.IP, or dotted strings into a
// canonical IPv4 string, rejecting unspecified (0.0.0.0) and loopback ranges.
func ParseIPv4(v any) string {
	var addr netip.Addr
	switch x := v.(type) {
	case nil:
		return ""
	case []byte:
		if len(x) == 4 {
			addr = netip.AddrFrom4([4]byte{x[0], x[1], x[2], x[3]})
		} else {
			p, err := netip.ParseAddr(strings.TrimSpace(string(x)))
			if err != nil || !p.Is4() {
				return ""
			}
			addr = p
		}
	case net.IP:
		ip4 := x.To4()
		if ip4 == nil {
			return ""
		}
		addr = netip.AddrFrom4([4]byte{ip4[0], ip4[1], ip4[2], ip4[3]})
	case string:
		s := strings.TrimSpace(x)
		if len(s) == 4 && !strings.Contains(s, ".") {
			addr = netip.AddrFrom4([4]byte{s[0], s[1], s[2], s[3]})
		} else {
			p, err := netip.ParseAddr(s)
			if err != nil || !p.Is4() {
				return ""
			}
			addr = p
		}
	default:
		return ""
	}
	if !addr.IsValid() || !addr.Is4() || addr.IsUnspecified() || addr.IsLoopback() {
		return ""
	}
	return addr.String()
}

// ParseLLDPManAddrSuffix parses lldpRemManAddrIfSubtype OID suffixes formatted
// as <timeMark>.<locPortNum>.<remIndex>.<addrSubtype>.<addrLen>.<o1>.<o2>.<o3>.<o4>.
func ParseLLDPManAddrSuffix(suffix string) (entryKey, ip string, ok bool) {
	parts := strings.Split(strings.Trim(suffix, "."), ".")
	if len(parts) < 9 {
		return "", "", false
	}
	if parts[3] != "1" || parts[4] != "4" {
		return "", "", false
	}
	ip = ParseIPv4(strings.Join(parts[5:9], "."))
	if ip == "" {
		return "", "", false
	}
	entryKey = strings.Join(parts[0:3], ".")
	return entryKey, ip, true
}

// NormalizePortName folds vendor interface prefixes into compact comparable
// tokens so "GigabitEthernet0/1" matches "Gi0/1".
func NormalizePortName(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" {
		return ""
	}
	replacements := [][2]string{
		{"twentyfivegige", "twe"},
		{"hundredgige", "hu"},
		{"hundredge", "hu"},
		{"tengigabitethernet", "te"},
		{"fortygigabitethernet", "fo"},
		{"fortyge", "fo"},
		{"gigabitethernet", "gi"},
		{"fastethernet", "fa"},
		{"ethernet", "eth"},
		{"port-channel", "po"},
	}
	for _, pair := range replacements {
		if strings.HasPrefix(s, pair[0]) {
			return pair[1] + strings.TrimPrefix(s, pair[0])
		}
	}
	return s
}

// ResolveLLDPLocalPort maps an LLDP local port number to its real ifIndex and
// display name by matching lldpLocPortId/lldpLocPortDesc against device_interfaces.
func ResolveLLDPLocalPort(locPortNum, locPortID, locPortDesc string, ifaces []models.DeviceInterface) (ifIndex, ifName string) {
	candidates := []string{strings.TrimSpace(locPortID), strings.TrimSpace(locPortDesc)}
	for _, cand := range candidates {
		if cand == "" {
			continue
		}
		candLower := strings.ToLower(cand)
		candNorm := NormalizePortName(cand)
		candMAC := NormalizeMAC(cand)
		for _, it := range ifaces {
			if strings.EqualFold(it.Name, cand) || strings.EqualFold(it.Descr, cand) || (it.Alias != "" && strings.EqualFold(it.Alias, cand)) {
				return it.IfIndex, it.Name
			}
			if candNorm != "" && (NormalizePortName(it.Name) == candNorm || NormalizePortName(it.Descr) == candNorm) {
				return it.IfIndex, it.Name
			}
			if strings.ToLower(it.Name) == candLower || strings.ToLower(it.Descr) == candLower {
				return it.IfIndex, it.Name
			}
			if candMAC != "" && it.MACAddress == candMAC {
				return it.IfIndex, it.Name
			}
		}
	}
	for _, it := range ifaces {
		if it.IfIndex == locPortNum {
			return it.IfIndex, it.Name
		}
	}
	fallbackName := locPortID
	if fallbackName == "" {
		fallbackName = locPortDesc
	}
	if fallbackName == "" {
		fallbackName = "if" + locPortNum
	}
	return locPortNum, fallbackName
}

// BuildObservationKey produces a deterministic dedup key for a neighbor
// reported on a given local interface.
func BuildObservationKey(localIfIndex, remoteMAC, remoteIP, remoteChassisID, remoteIdentity, remotePortID string) string {
	_ = localIfIndex
	if m := NormalizeMAC(remoteMAC); m != "" {
		return "mac:" + m
	}
	if ip := ParseIPv4(remoteIP); ip != "" {
		return "ip:" + ip
	}
	if c := strings.ToLower(strings.TrimSpace(remoteChassisID)); c != "" {
		return "chassis:" + c
	}
	id := strings.ToLower(strings.TrimSpace(remoteIdentity))
	port := NormalizePortName(remotePortID)
	if id != "" || port != "" {
		return "id:" + id + ":" + port
	}
	return "unknown"
}

func protocolRank(p string) int {
	switch p {
	case ProtocolLLDP:
		return 3
	case ProtocolCDP:
		return 2
	case ProtocolMikroTik:
		return 1
	default:
		return 0
	}
}

// MergeSamePortObservations combines duplicate neighbor reports on the same
// local interface emitted by multiple protocols (e.g. LLDP + MikroTik MNDP),
// preferring LLDP > CDP > MikroTik while preserving complementary fields.
func MergeSamePortObservations(obs []models.DiscoveredNeighbor) []models.DiscoveredNeighbor {
	if len(obs) <= 1 {
		return obs
	}
	sorted := make([]models.DiscoveredNeighbor, len(obs))
	copy(sorted, obs)
	sort.SliceStable(sorted, func(i, j int) bool {
		return protocolRank(sorted[i].Protocol) > protocolRank(sorted[j].Protocol)
	})

	out := make([]models.DiscoveredNeighbor, 0, len(sorted))
	for _, cand := range sorted {
		merged := false
		for i := range out {
			if out[i].LocalIfIndex != cand.LocalIfIndex {
				continue
			}
			if !sameNeighborOnPort(out[i], cand) {
				continue
			}
			mergeObservationFields(&out[i], cand)
			merged = true
			break
		}
		if !merged {
			out = append(out, cand)
		}
	}
	return out
}

func sameNeighborOnPort(a, b models.DiscoveredNeighbor) bool {
	if a.RemoteMAC != "" && b.RemoteMAC != "" && a.RemoteMAC == b.RemoteMAC {
		return true
	}
	if a.RemoteIP != "" && b.RemoteIP != "" && a.RemoteIP == b.RemoteIP {
		return true
	}
	idA := strings.ToLower(strings.TrimSpace(a.RemoteIdentity))
	idB := strings.ToLower(strings.TrimSpace(b.RemoteIdentity))
	if idA != "" && idB != "" && idA == idB {
		return true
	}
	return false
}

func mergeObservationFields(dst *models.DiscoveredNeighbor, src models.DiscoveredNeighbor) {
	if dst.LocalIfName == "" && src.LocalIfName != "" {
		dst.LocalIfName = src.LocalIfName
	}
	if dst.RemoteIP == "" && src.RemoteIP != "" {
		dst.RemoteIP = src.RemoteIP
	}
	if dst.RemoteMAC == "" && src.RemoteMAC != "" {
		dst.RemoteMAC = src.RemoteMAC
	}
	if dst.RemoteChassisID == "" && src.RemoteChassisID != "" {
		dst.RemoteChassisID = src.RemoteChassisID
	}
	if dst.RemoteIdentity == "" && src.RemoteIdentity != "" {
		dst.RemoteIdentity = src.RemoteIdentity
	}
	if dst.RemotePlatform == "" && src.RemotePlatform != "" {
		dst.RemotePlatform = src.RemotePlatform
	}
	if dst.RemoteVersion == "" && src.RemoteVersion != "" {
		dst.RemoteVersion = src.RemoteVersion
	}
	if dst.RemotePortID == "" && src.RemotePortID != "" {
		dst.RemotePortID = src.RemotePortID
	}
	if dst.RemotePortDesc == "" && src.RemotePortDesc != "" {
		dst.RemotePortDesc = src.RemotePortDesc
	}
}

func walkIndexed(params *gosnmp.GoSNMP, root string, fn func(idx string, pdu gosnmp.SnmpPDU)) error {
	prefix := strings.TrimPrefix(root, ".")
	return params.BulkWalk(root, func(pdu gosnmp.SnmpPDU) error {
		if isMissingPDU(pdu) {
			return nil
		}
		name := strings.TrimPrefix(pdu.Name, ".")
		if !strings.HasPrefix(name, prefix+".") {
			return nil
		}
		idx := strings.TrimPrefix(name, prefix+".")
		fn(idx, pdu)
		return nil
	})
}

func isMissingPDU(pdu gosnmp.SnmpPDU) bool {
	return pdu.Type == gosnmp.NoSuchObject || pdu.Type == gosnmp.NoSuchInstance || pdu.Type == gosnmp.EndOfMibView
}

func asText(v any) string {
	var s string
	switch x := v.(type) {
	case []byte:
		s = string(x)
	case string:
		s = x
	default:
		return ""
	}
	s = strings.ReplaceAll(s, "\x00", "")
	s = strings.ToValidUTF8(s, "")
	return strings.TrimSpace(s)
}

func isLikelyPrintablePortBytes(b []byte) bool {
	if len(b) != 6 {
		return false
	}
	hasAlnum := false
	for _, c := range b {
		if c < 0x20 || c > 0x7e {
			return false
		}
		if (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') {
			hasAlnum = true
		}
	}
	return hasAlnum
}

func decodeLLDPNetworkAddr(v any) string {
	var b []byte
	switch x := v.(type) {
	case []byte:
		b = x
	case string:
		b = []byte(x)
	}
	if len(b) == 5 && b[0] == 0x01 {
		if ip := ParseIPv4(b[1:5]); ip != "" {
			return ip
		}
	}
	if ip := ParseIPv4(v); ip != "" {
		return ip
	}
	return asText(v)
}

func decodeLLDPPortID(subtype int64, v any) string {
	switch subtype {
	case 3: // macAddress
		if m := NormalizeMAC(v); m != "" {
			return m
		}
		if id, ok := formatBinaryIdentifier(v); ok {
			return id
		}
		return asText(v)
	case 4: // networkAddress
		return decodeLLDPNetworkAddr(v)
	case 1, 2, 5, 6, 7:
		if id, ok := formatBinaryIdentifier(v); ok {
			return id
		}
		return asText(v)
	default:
		return asPortOrMAC(v)
	}
}

func decodeLLDPChassisID(subtype int64, v any) string {
	switch subtype {
	case 4: // macAddress
		if m := NormalizeMAC(v); m != "" {
			return m
		}
		if id, ok := formatBinaryIdentifier(v); ok {
			return id
		}
		return asText(v)
	case 5: // networkAddress
		return decodeLLDPNetworkAddr(v)
	case 1, 2, 3, 6, 7:
		if id, ok := formatBinaryIdentifier(v); ok {
			return id
		}
		return asText(v)
	default:
		return asChassisID(v)
	}
}

func asPortOrMAC(v any) string {
	if b, ok := v.([]byte); ok && isLikelyPrintablePortBytes(b) {
		return asText(b)
	}
	if m := NormalizeMAC(v); m != "" {
		return m
	}
	if id, ok := formatBinaryIdentifier(v); ok {
		return id
	}
	return asText(v)
}

func asChassisID(v any) string {
	if m := NormalizeMAC(v); m != "" {
		return m
	}
	if id, ok := formatBinaryIdentifier(v); ok {
		return id
	}
	return asText(v)
}

func formatBinaryIdentifier(v any) (string, bool) {
	var b []byte
	switch x := v.(type) {
	case []byte:
		b = x
	case string:
		b = []byte(x)
	default:
		return "", false
	}
	if len(b) == 0 {
		return "", false
	}
	if !utf8.Valid(b) {
		return hex.EncodeToString(b), true
	}
	for _, c := range b {
		if c != 0 && (c < 0x20 || c == 0x7f) {
			return hex.EncodeToString(b), true
		}
	}
	return "", false
}

func asInt64(v any) (int64, bool) {
	if v == nil {
		return 0, false
	}
	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return rv.Int(), true
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return int64(rv.Uint()), true
	}
	return 0, false
}

func appendUnique(list []string, item string) []string {
	for _, existing := range list {
		if existing == item {
			return list
		}
	}
	return append(list, item)
}

func indexInterfacesByID(ifaces []models.DeviceInterface) map[string]models.DeviceInterface {
	m := make(map[string]models.DeviceInterface, len(ifaces))
	for _, it := range ifaces {
		m[it.IfIndex] = it
	}
	return m
}
