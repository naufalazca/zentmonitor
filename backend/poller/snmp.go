package poller

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/gosnmp/gosnmp"

	"zentmonitor/models"
	"zentmonitor/snmpoid"
)

type snmpOID struct {
	Name string `json:"name"`
	OID  string `json:"oid"`
}

type snmpConfig struct {
	Host       string    `json:"host"`
	Port       uint16    `json:"port"`
	Version    string    `json:"version"` // "1" | "2c" (v3 not yet supported)
	Community  string    `json:"community"`
	Profile    string    `json:"profile,omitempty"` // e.g. "mikrotik" → use vendor profile
	OIDs       []snmpOID `json:"oids,omitempty"`
	Groups     []string  `json:"groups,omitempty"`     // system,cpu,memory,interfaces,health; empty = all
	Interfaces []string  `json:"interfaces,omitempty"` // ifIndex allowlist; empty = none
}

// metricSpec is a resolved scalar or walk OID to poll.
type metricSpec struct {
	name  string
	oid   string
	walk  bool
	scale float64
	group string
}

// groupSelector reports whether a metric in the given poll group should be
// collected. An empty selection means "all". Ungrouped metrics always pass.
func groupSelector(groups []string) func(string) bool {
	if len(groups) == 0 {
		return func(string) bool { return true }
	}
	set := make(map[string]bool, len(groups))
	for _, g := range groups {
		set[g] = true
	}
	return func(g string) bool { return g == "" || set[g] }
}

// interfaceSelector builds an ifIndex allowlist; an empty selection means no
// interfaces are polled.
func interfaceSelector(ids []string) map[string]bool {
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}
	return set
}

// hostResGroup classifies a hostResources metric name into its poll group.
func hostResGroup(name string) string {
	return snmpoid.HostResGroup(name)
}

type snmpCollector struct{}

func (snmpCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	var cfg snmpConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		return nil, fmt.Errorf("snmp config: %w", err)
	}
	if cfg.Host == "" {
		return nil, fmt.Errorf("snmp config: host required")
	}
	if cfg.Port == 0 {
		cfg.Port = 161
	}
	if cfg.Community == "" {
		cfg.Community = "public"
	}

	version, err := parseVersion(cfg.Version)
	if err != nil {
		return nil, err
	}

	groupSel := groupSelector(cfg.Groups)
	ifaceSel := interfaceSelector(cfg.Interfaces)

	var specs []metricSpec
	var tables []snmpoid.Table
	hostRes := false
	if cfg.Profile != "" {
		p, ok := snmpoid.ProfileFor(cfg.Profile)
		if !ok {
			return nil, fmt.Errorf("snmp config: unknown profile %q", cfg.Profile)
		}
		for _, m := range p.Metrics {
			if !groupSel(m.Group) {
				continue
			}
			specs = append(specs, metricSpec{name: m.Name, oid: m.OID, walk: m.Walk, scale: m.Scale, group: m.Group})
		}
		for _, tb := range p.Tables {
			if groupSel(tb.Group) {
				tables = append(tables, tb)
			}
		}
		hostRes = p.HostResources && (groupSel("cpu") || groupSel("memory"))
	}
	for _, o := range cfg.OIDs {
		oid, ok := resolveOID(o)
		if !ok {
			return nil, fmt.Errorf("snmp config: unknown oid %q (no dotted oid and no preset)", o.Name)
		}
		name := o.Name
		if name == "" {
			name = oid
		}
		specs = append(specs, metricSpec{name: name, oid: oid})
	}
	if len(specs) == 0 && len(tables) == 0 && !hostRes {
		return nil, fmt.Errorf("snmp config: no oids and no profile metrics")
	}

	reqTimeout, reqRetries := snmpRetryBudget(t.TimeoutSeconds)
	params := &gosnmp.GoSNMP{
		Target:    cfg.Host,
		Port:      cfg.Port,
		Community: cfg.Community,
		Version:   version,
		Timeout:   reqTimeout,
		Retries:   reqRetries,
		MaxOids:   gosnmp.MaxOids,
	}
	if err := params.Connect(); err != nil {
		return nil, fmt.Errorf("snmp connect: %w", err)
	}
	defer params.Conn.Close()

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	// Interface names are a backend concern: attach them as a label so clients
	// receive clean, display-ready JSON instead of resolving names themselves.
	// Only worth walking when at least one interface is actually allowed.
	var ifNames map[string]string
	if len(ifaceSel) > 0 {
		for _, s := range specs {
			if s.walk && s.group == "interfaces" {
				ifNames = collectInterfaceNames(params)
				break
			}
		}
	}
	return collectAll(params, specs, tables, hostRes, ifaceSel, groupSel, ifNames)
}

func collectAll(params *gosnmp.GoSNMP, specs []metricSpec, tables []snmpoid.Table, hostRes bool, ifaceSel map[string]bool, groupSel func(string) bool, ifNames map[string]string) ([]models.Metric, error) {
	out, firstErr := collectSpecs(params, specs, ifaceSel, ifNames)
	fail := func(err error) {
		if firstErr == nil {
			firstErr = err
		}
	}
	for _, tb := range tables {
		ms, err := collectTable(params, tb)
		if err != nil {
			fail(err)
			continue
		}
		out = append(out, ms...)
	}
	if hostRes {
		ms, err := collectHostResources(params)
		if err != nil {
			fail(err)
		}
		for _, m := range ms {
			if groupSel(hostResGroup(m.Metric)) {
				out = append(out, m)
			}
		}
	}
	return out, firstErr
}

// collectInterfaceNames maps ifIndex → a display name for labelling interface
// metrics. ifAlias (ifXTable.18) wins when the operator filled it in — it is the
// free-text description ("JKT-IX", "ether4 | OLT GE1") and reads better than the
// bare port name; ifDescr is the fallback for the majority of devices whose
// alias column is empty. Best-effort: a failed walk just yields no names.
func collectInterfaceNames(params *gosnmp.GoSNMP) map[string]string {
	names := map[string]string{}
	_ = walkIndexed(params, "1.3.6.1.2.1.2.2.1.2", func(idx string, pdu gosnmp.SnmpPDU) {
		if s, ok := asString(pdu.Value); ok && s != "" {
			names[idx] = s
		}
	})
	// ifAlias (ifXTable.18) is the operator's free-text description and is where
	// most MikroTiks put "PORT | tujuan" once ifDescr stays bare ("sfp-sfpplus1").
	// Keep the port name in front so a tile still says which port the link is on.
	_ = walkIndexed(params, "1.3.6.1.2.1.31.1.1.1.18", func(idx string, pdu gosnmp.SnmpPDU) {
		s, ok := asString(pdu.Value)
		if !ok || s == "" || s == names[idx] {
			return
		}
		if names[idx] == "" {
			names[idx] = s
			return
		}
		names[idx] += " | " + s
	})
	return names
}

// collectSpecs walks every column and returns whatever it managed to read. A
// walk that fails costs only its own column: returning nil here threw away the
// scalars and every column already read, so one slow OID blanked the whole
// device for that cycle (30-70% of polls on a busy router).
func collectSpecs(params *gosnmp.GoSNMP, specs []metricSpec, ifaceSel map[string]bool, ifNames map[string]string) ([]models.Metric, error) {
	var out []models.Metric
	var firstErr error
	fail := func(err error) {
		if firstErr == nil {
			firstErr = err
		}
	}

	// Batch all scalar (non-walk) OIDs into a single GET.
	var scalarIdx []int
	var scalarOIDs []string
	for i, s := range specs {
		if !s.walk {
			scalarIdx = append(scalarIdx, i)
			scalarOIDs = append(scalarOIDs, s.oid)
		}
	}
	if len(scalarOIDs) > 0 {
		pkt, err := params.Get(scalarOIDs)
		if err != nil {
			fail(fmt.Errorf("snmp get: %w", err))
		} else {
			for j, pdu := range pkt.Variables {
				v, ok := snmpValue(pdu.Value)
				if !ok {
					continue
				}
				s := specs[scalarIdx[j]]
				out = append(out, models.Metric{
					Metric: s.name,
					Value:  applyScale(v, s.scale),
				})
			}
		}
	}

	// Walk table columns. Skip interface columns entirely when no interface is
	// allowed, so a "none" selection costs no walk round-trips.
	for _, s := range specs {
		if !s.walk {
			continue
		}
		if s.group == "interfaces" && len(ifaceSel) == 0 {
			continue
		}
		prefix := strings.TrimPrefix(s.oid, ".")
		err := params.BulkWalk(s.oid, func(pdu gosnmp.SnmpPDU) error {
			v, ok := snmpValue(pdu.Value)
			if !ok {
				return nil
			}
			// An SFP slot without DDM answers 0 for rx/tx power and module
			// temperature. 0 dBm reads as "perfect signal" and 0 °C as a
			// plausible reading, so the row is a lie, not a measurement:
			// dropping it keeps the sensor off the board instead of drawing a
			// flat line that looks like a dead graph.
			if v == 0 && strings.HasPrefix(s.name, "mtxrOptical") {
				return nil
			}
			name := strings.TrimPrefix(pdu.Name, ".")
			idx := strings.TrimPrefix(name, prefix+".")
			if !keepInterface(s, idx, ifaceSel) {
				return nil
			}
			labels := map[string]any{"ifIndex": idx}
			if n := ifNames[idx]; n != "" {
				labels["name"] = n
			}
			out = append(out, models.Metric{
				Metric: s.name,
				Value:  applyScale(v, s.scale),
				Labels: labels,
			})
			return nil
		})
		if err != nil {
			fail(fmt.Errorf("snmp walk %s: %w", s.name, err))
		}
	}
	return out, firstErr
}

// collectTable walks a name/value/unit gauge table and emits one metric per row,
// named by the name column and scaled by its unit code.
func collectTable(params *gosnmp.GoSNMP, tb snmpoid.Table) ([]models.Metric, error) {
	names := map[string]string{}
	if err := walkIndexed(params, tb.Root+"."+tb.NameCol, func(idx string, pdu gosnmp.SnmpPDU) {
		if s, ok := asString(pdu.Value); ok {
			names[idx] = s
		}
	}); err != nil {
		return nil, fmt.Errorf("snmp table %s names: %w", tb.Name, err)
	}

	units := map[string]string{}
	if tb.UnitCol != "" {
		if err := walkIndexed(params, tb.Root+"."+tb.UnitCol, func(idx string, pdu gosnmp.SnmpPDU) {
			if v, ok := snmpValue(pdu.Value); ok {
				units[idx] = strconv.Itoa(int(v))
			}
		}); err != nil {
			return nil, fmt.Errorf("snmp table %s units: %w", tb.Name, err)
		}
	}

	var out []models.Metric
	err := walkIndexed(params, tb.Root+"."+tb.ValueCol, func(idx string, pdu gosnmp.SnmpPDU) {
		v, ok := snmpValue(pdu.Value)
		if !ok {
			return
		}
		name := names[idx]
		if name == "" {
			name = tb.Name + "." + idx
		}
		// SFP module temperature is emitted per-interface from mtxrOpticalTable;
		// skip the device-wide gauge row so it doesn't double up under health.
		if strings.HasPrefix(strings.ToLower(name), "sfp") && strings.Contains(strings.ToLower(name), "temp") {
			return
		}
		scale := 1.0
		labels := map[string]any{}
		if tb.Group != "" {
			labels["group"] = tb.Group
		}
		if code, ok := units[idx]; ok {
			labels["unit"] = code
			if s, ok := tb.UnitScale[code]; ok {
				scale = s
			}
		}
		out = append(out, models.Metric{
			Metric: name,
			Value:  v * scale,
			Labels: labels,
		})
	})
	if err != nil {
		return nil, fmt.Errorf("snmp table %s values: %w", tb.Name, err)
	}
	return out, nil
}

// collectHostResources reads HOST-RESOURCES-MIB: average CPU load across cores
// and memory/disk usage from hrStorageTable.
func collectHostResources(params *gosnmp.GoSNMP) ([]models.Metric, error) {
	var out []models.Metric

	var sum float64
	var n int
	if err := walkIndexed(params, "1.3.6.1.2.1.25.3.3.1.2", func(_ string, pdu gosnmp.SnmpPDU) {
		if v, ok := snmpValue(pdu.Value); ok {
			sum += v
			n++
		}
	}); err != nil {
		return nil, fmt.Errorf("hr processor load: %w", err)
	}
	if n > 0 {
		out = append(out, models.Metric{
			Metric: "hrProcessorLoad",
			Value:  sum / float64(n),
			Labels: map[string]any{"cores": n},
		})
	}

	const base = "1.3.6.1.2.1.25.2.3.1"
	names := map[string]string{}
	types := map[string]string{}
	alloc := map[string]float64{}
	size := map[string]float64{}
	used := map[string]float64{}
	if err := walkIndexed(params, base+".3", func(idx string, pdu gosnmp.SnmpPDU) {
		if s, ok := asString(pdu.Value); ok {
			names[idx] = s
		}
	}); err != nil {
		return nil, fmt.Errorf("hr storage names: %w", err)
	}
	if err := walkIndexed(params, base+".2", func(idx string, pdu gosnmp.SnmpPDU) {
		if s, ok := asString(pdu.Value); ok {
			types[idx] = strings.TrimPrefix(s, ".")
		}
	}); err != nil {
		return nil, fmt.Errorf("hr storage types: %w", err)
	}
	walkNum := func(col string, dst map[string]float64) error {
		return walkIndexed(params, base+"."+col, func(idx string, pdu gosnmp.SnmpPDU) {
			if v, ok := snmpValue(pdu.Value); ok {
				dst[idx] = v
			}
		})
	}
	if err := walkNum("4", alloc); err != nil {
		return nil, err
	}
	if err := walkNum("5", size); err != nil {
		return nil, err
	}
	if err := walkNum("6", used); err != nil {
		return nil, err
	}

	for idx, sz := range size {
		a := alloc[idx]
		if a == 0 {
			a = 1
		}
		pct := 0.0
		if sz > 0 {
			pct = used[idx] / sz * 100
		}
		var prefix string
		switch types[idx] {
		case "1.3.6.1.2.1.25.2.1.2": // hrStorageRam
			prefix = "hrMemory"
		case "1.3.6.1.2.1.25.2.1.4": // hrStorageFixedDisk
			prefix = "hrDisk"
		default:
			prefix = "hrStorage"
		}
		lbl := map[string]any{"name": names[idx]}
		out = append(out,
			models.Metric{Metric: prefix + "TotalBytes", Value: sz * a, Labels: lbl},
			models.Metric{Metric: prefix + "UsedBytes", Value: used[idx] * a, Labels: lbl},
			models.Metric{Metric: prefix + "UsedPct", Value: pct, Labels: lbl},
		)
	}
	return out, nil
}

// keepInterface reports whether a walked row should be emitted given the
// per-interface allowlist. Interface metrics pass only when explicitly listed;
// non-interface metrics always pass.
func keepInterface(s metricSpec, idx string, ifaceSel map[string]bool) bool {
	return s.group != "interfaces" || ifaceSel[idx]
}

func walkIndexed(params *gosnmp.GoSNMP, root string, fn func(idx string, pdu gosnmp.SnmpPDU)) error {
	prefix := strings.TrimPrefix(root, ".")
	return params.BulkWalk(root, func(pdu gosnmp.SnmpPDU) error {
		name := strings.TrimPrefix(pdu.Name, ".")
		idx := strings.TrimPrefix(name, prefix+".")
		fn(idx, pdu)
		return nil
	})
}

func asString(v any) (string, bool) {
	switch x := v.(type) {
	case []byte:
		return string(x), true
	case string:
		return x, true
	}
	return "", false
}

func applyScale(v, scale float64) float64 {
	if scale == 0 {
		return v
	}
	return v * scale
}

func resolveOID(o snmpOID) (string, bool) {
	if o.OID != "" {
		return o.OID, true
	}
	if p, ok := snmpoid.Lookup(o.Name); ok {
		return p.OID, true
	}
	return "", false
}

func snmpValue(v any) (float64, bool) {
	switch x := v.(type) {
	case uint:
		return float64(x), true
	case uint8:
		return float64(x), true
	case uint16:
		return float64(x), true
	case uint32:
		return float64(x), true
	case uint64:
		return float64(x), true
	case int:
		return float64(x), true
	case int32:
		return float64(x), true
	case int64:
		return float64(x), true
	case float32:
		return float64(x), true
	case float64:
		return x, true
	}
	// gosnmp uses named integer types (Counter32, Counter64, Gauge32, TimeTicks,
	// Integer, ...). Reflection decodes any numeric named type uniformly.
	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return float64(rv.Uint()), true
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return float64(rv.Int()), true
	case reflect.Float32, reflect.Float64:
		return rv.Float(), true
	}
	return 0, false
}

// snmpRetryBudget bounds what one lost UDP reply can cost. 5s x 2 retries meant
// a single dropped datagram on a congested link ate 15s of a 25s poll cycle and
// the remaining walk died on the deadline, leaving partial metrics plus an
// enrich_failed problem. 3s x 1 retry caps a lost request at 6s, so a lossy
// cycle still finishes. ponytail: fixed caps until per-target timeout_seconds
// is tuned; pass it through here if one target ever needs a longer leash.
func snmpRetryBudget(timeoutSeconds int) (req time.Duration, retries int) {
	req = time.Duration(timeoutSeconds) * time.Second
	if req <= 0 || req > 3*time.Second {
		req = 3 * time.Second
	}
	return req, 1
}
