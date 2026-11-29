package poller

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gosnmp/gosnmp"

	"zentmonitor/snmpoid"
)

// DiscoverRequest is the one-shot SNMP probe input. It is independent of a
// target's stored config so discovery never persists anything.
type DiscoverRequest struct {
	Host           string
	Port           uint16
	Version        string // "1" | "2c"; v3 returns an error
	Community      string
	Profile        string // optional manual override; empty = auto-detect
	TimeoutSeconds int
}

// DiscoverySys is the identity reported by SNMP system scalars.
type DiscoverySys struct {
	Name        string  `json:"name"`
	Descr       string  `json:"descr"`
	UptimeTicks float64 `json:"uptime_ticks"`
	ObjectID    string  `json:"object_id"`
}

// DiscoveredInterface is one row of ifTable.
type DiscoveredInterface struct {
	Index      string  `json:"index"`
	Name       string  `json:"name"`
	Descr      string  `json:"descr"`
	Type       int     `json:"type"`
	Speed      float64 `json:"speed"`
	OperStatus int     `json:"oper_status"`
}

// DiscoveryResult is the successful discovery payload.
type DiscoveryResult struct {
	Sys        DiscoverySys          `json:"sys"`
	Vendor     string                `json:"vendor"`
	Profile    string                `json:"profile"`
	Groups     []string              `json:"groups"`
	Interfaces []DiscoveredInterface `json:"interfaces"`
}

func parseVersion(v string) (gosnmp.SnmpVersion, error) {
	switch v {
	case "", "2c":
		return gosnmp.Version2c, nil
	case "1":
		return gosnmp.Version1, nil
	case "3":
		return 0, fmt.Errorf("snmp config: v3 not supported yet")
	default:
		return 0, fmt.Errorf("snmp config: unknown version %q", v)
	}
}

// Discover probes a device once: system scalars + ifTable walks, then derives
// the vendor profile and available poll groups.
func Discover(ctx context.Context, req DiscoverRequest) (DiscoveryResult, error) {
	if req.Host == "" {
		return DiscoveryResult{}, fmt.Errorf("snmp config: host required")
	}
	if req.Port == 0 {
		req.Port = 161
	}
	if req.Community == "" {
		req.Community = "public"
	}
	version, err := parseVersion(req.Version)
	if err != nil {
		return DiscoveryResult{}, err
	}
	timeout := time.Duration(req.TimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = 10 * time.Second
	}

	params := &gosnmp.GoSNMP{
		Target:    req.Host,
		Port:      req.Port,
		Community: req.Community,
		Version:   version,
		Timeout:   timeout,
		Retries:   1,
		MaxOids:   gosnmp.MaxOids,
	}
	if err := params.Connect(); err != nil {
		return DiscoveryResult{}, fmt.Errorf("snmp connect: %w", err)
	}
	defer params.Conn.Close()

	if err := ctx.Err(); err != nil {
		return DiscoveryResult{}, err
	}

	var res DiscoveryResult
	if err := collectIdentity(params, &res.Sys); err != nil {
		return DiscoveryResult{}, err
	}
	ifs, err := collectInterfaces(params)
	if err != nil {
		return DiscoveryResult{}, err
	}
	res.Interfaces = ifs

	vendor, ok := snmpoid.DetectProfile(res.Sys.ObjectID)
	if req.Profile != "" {
		vendor, ok = req.Profile, true
	}
	if ok {
		if p, found := snmpoid.ProfileFor(vendor); found {
			res.Vendor = vendor
			res.Profile = vendor
			res.Groups = groupsFor(p)
		}
	}
	if len(res.Groups) == 0 {
		res.Groups = []string{"system", "interfaces"}
	}
	return res, nil
}

func collectIdentity(params *gosnmp.GoSNMP, sys *DiscoverySys) error {
	oids := []string{
		"1.3.6.1.2.1.1.1.0", // sysDescr
		"1.3.6.1.2.1.1.2.0", // sysObjectID
		"1.3.6.1.2.1.1.5.0", // sysName
		"1.3.6.1.2.1.1.3.0", // sysUpTime
	}
	pkt, err := params.Get(oids)
	if err != nil {
		return fmt.Errorf("snmp get identity: %w", err)
	}
	for _, pdu := range pkt.Variables {
		name := strings.TrimPrefix(pdu.Name, ".")
		switch name {
		case oids[0]:
			sys.Descr, _ = asString(pdu.Value)
		case oids[1]:
			s, _ := asString(pdu.Value)
			sys.ObjectID = strings.TrimPrefix(strings.TrimSuffix(s, "."), ".")
		case oids[2]:
			sys.Name, _ = asString(pdu.Value)
		case oids[3]:
			if v, ok := snmpValue(pdu.Value); ok {
				sys.UptimeTicks = v
			}
		}
	}
	return nil
}

func collectInterfaces(params *gosnmp.GoSNMP) ([]DiscoveredInterface, error) {
	descr := map[string]string{}
	name := map[string]string{}
	typ := map[string]int{}
	speed := map[string]float64{}
	oper := map[string]int{}

	if err := walkIndexed(params, "1.3.6.1.2.1.2.2.1.2", func(idx string, pdu gosnmp.SnmpPDU) {
		if s, ok := asString(pdu.Value); ok {
			descr[idx] = s
		}
	}); err != nil {
		return nil, fmt.Errorf("snmp walk ifDescr: %w", err)
	}
	_ = walkIndexed(params, "1.3.6.1.2.1.31.1.1.1.1", func(idx string, pdu gosnmp.SnmpPDU) {
		if s, ok := asString(pdu.Value); ok {
			name[idx] = s
		}
	})
	if err := walkIndexed(params, "1.3.6.1.2.1.2.2.1.3", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := snmpValue(pdu.Value); ok {
			typ[idx] = int(v)
		}
	}); err != nil {
		return nil, fmt.Errorf("snmp walk ifType: %w", err)
	}
	if err := walkIndexed(params, "1.3.6.1.2.1.2.2.1.5", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := snmpValue(pdu.Value); ok {
			speed[idx] = v
		}
	}); err != nil {
		return nil, fmt.Errorf("snmp walk ifSpeed: %w", err)
	}
	// ifHighSpeed (Mbps) overrides the 32-bit ifSpeed, which saturates near
	// 4.29 Gbps and misreports 10G/25G/40G links.
	_ = walkIndexed(params, "1.3.6.1.2.1.31.1.1.1.15", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := snmpValue(pdu.Value); ok && v > 0 {
			speed[idx] = v * 1000000
		}
	})
	if err := walkIndexed(params, "1.3.6.1.2.1.2.2.1.8", func(idx string, pdu gosnmp.SnmpPDU) {
		if v, ok := snmpValue(pdu.Value); ok {
			oper[idx] = int(v)
		}
	}); err != nil {
		return nil, fmt.Errorf("snmp walk ifOperStatus: %w", err)
	}

	idxs := make([]string, 0, len(descr))
	for idx := range descr {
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

	out := make([]DiscoveredInterface, 0, len(idxs))
	for _, idx := range idxs {
		n := name[idx]
		if n == "" {
			n = descr[idx]
		}
		if n == "" {
			n = "if" + idx
		}
		out = append(out, DiscoveredInterface{
			Index:      idx,
			Name:       n,
			Descr:      descr[idx],
			Type:       typ[idx],
			Speed:      speed[idx],
			OperStatus: oper[idx],
		})
	}
	return out, nil
}

// groupsFor lists the poll groups a profile can provide, in display order.
func groupsFor(p snmpoid.Profile) []string {
	groups := []string{"system"}
	if p.HostResources {
		groups = append(groups, "cpu", "memory")
	}
	groups = append(groups, "interfaces")
	hasHealth := false
	for _, m := range p.Metrics {
		if m.Group == "health" {
			hasHealth = true
			break
		}
	}
	if !hasHealth {
		for _, tb := range p.Tables {
			if tb.Group == "health" {
				hasHealth = true
				break
			}
		}
	}
	if hasHealth {
		groups = append(groups, "health")
	}
	return groups
}
