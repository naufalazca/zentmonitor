// Package snmpoid holds a catalog of common SNMP OIDs. Targets can reference
// these presets by name instead of hard-coding dotted OID strings.
package snmpoid

import (
	_ "embed"
	"encoding/json"
)

//go:embed oids.json
var raw []byte

type OID struct {
	Name        string `json:"name"`
	OID         string `json:"oid"`
	Description string `json:"description,omitempty"`
}

var (
	catalog []OID
	byName  map[string]OID
)

func init() {
	if err := json.Unmarshal(raw, &catalog); err != nil {
		panic("snmpoid: invalid oids.json: " + err.Error())
	}
	byName = make(map[string]OID, len(catalog))
	for _, o := range catalog {
		byName[o.Name] = o
	}
}

// All returns the full catalog.
func All() []OID { return catalog }

// Lookup resolves a preset OID by name.
func Lookup(name string) (OID, bool) {
	o, ok := byName[name]
	return o, ok
}
