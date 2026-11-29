package snmpoid

import (
	"embed"
	"encoding/json"
	"io/fs"
	"path"
	"sort"
	"strings"
)

//go:embed */profile.json
var profileFS embed.FS

// Metric is one pollable OID in a vendor profile.
type Metric struct {
	Name  string  `json:"name"`
	OID   string  `json:"oid"`
	Walk  bool    `json:"walk,omitempty"`  // walk the subtree; one metric per index
	Scale float64 `json:"scale,omitempty"` // multiply raw value (e.g. 0.1 for d-1); 0/absent = ×1
	Group string  `json:"group,omitempty"` // poll group: system|cpu|memory|interfaces|health; empty = always
}

// Profile is a curated, per-vendor set of OIDs (derived from the vendor's MIB,
// which is kept alongside as <vendor>/<vendor>.mib for reference).
type Profile struct {
	Vendor        string   `json:"vendor"`
	Detect        []string `json:"detect,omitempty"` // sysObjectID prefixes for auto-detect
	HostResources bool     `json:"hostResources,omitempty"`
	Metrics       []Metric `json:"metrics"`
	Tables        []Table  `json:"tables,omitempty"`
}

// Table describes a name/value/unit gauge table (e.g. MikroTik mtxrGaugeTable):
// one metric emitted per row, named by the name column and scaled by unit.
type Table struct {
	Name      string             `json:"name"`
	Root      string             `json:"root"`
	NameCol   string             `json:"nameCol"`
	ValueCol  string             `json:"valueCol"`
	UnitCol   string             `json:"unitCol,omitempty"`
	UnitScale map[string]float64 `json:"unitScale,omitempty"` // unit code → multiplier
	Group     string             `json:"group,omitempty"`     // poll group; empty = always
}

var profiles = map[string]Profile{}
var metricGroups = map[string]string{}

func init() {
	entries, err := fs.ReadDir(profileFS, ".")
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		b, err := profileFS.ReadFile(path.Join(e.Name(), "profile.json"))
		if err != nil {
			continue
		}
		var p Profile
		if json.Unmarshal(b, &p) != nil {
			continue
		}
		if p.Vendor == "" {
			p.Vendor = e.Name()
		}
		profiles[p.Vendor] = p
		for _, m := range p.Metrics {
			if m.Group != "" {
				metricGroups[m.Name] = m.Group
			}
		}
	}
}

func HostResGroup(name string) string {
	switch {
	case name == "hrProcessorLoad":
		return "cpu"
	case strings.HasPrefix(name, "hrMemory"), strings.HasPrefix(name, "hrDisk"), strings.HasPrefix(name, "hrStorage"):
		return "memory"
	}
	return ""
}

func GroupFor(name string) string {
	if group := metricGroups[name]; group != "" {
		return group
	}
	return HostResGroup(name)
}

func ProfileFor(vendor string) (Profile, bool) {
	p, ok := profiles[vendor]
	return p, ok
}

// DetectProfile maps a sysObjectID to a profile vendor by matching each
// profile's Detect prefixes. Prefix compare is trailing-dot safe.
func DetectProfile(sysOID string) (string, bool) {
	oid := strings.TrimSuffix(sysOID, ".")
	for _, p := range profiles {
		for _, d := range p.Detect {
			d = strings.TrimSuffix(d, ".")
			if d != "" && strings.HasPrefix(oid, d) {
				return p.Vendor, true
			}
		}
	}
	return "", false
}

func Profiles() []Profile {
	out := make([]Profile, 0, len(profiles))
	for _, p := range profiles {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Vendor < out[j].Vendor })
	return out
}
