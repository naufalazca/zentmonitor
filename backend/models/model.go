package models

import (
	"encoding/json"
	"time"
)

type Kind string

const (
	KindICMP   Kind = "icmp"
	KindSNMP   Kind = "snmp"
	KindScript Kind = "script"
)

// PollIntervalSeconds is the poll cadence for every icmp/snmp target. It is a
// constant, not a per-target setting: every graph bucket is floored at 300s so
// a 5-minute sample feeds one bucket, and availabilityInterval can only judge
// gaps from a value that never varies.
const PollIntervalSeconds = 300

// PollTimeoutSeconds is the SNMP/ICMP per-poll timeout. A 25s walk still fits
// well inside the 300s poll slot (leaving room for the in-interval retries),
// and slow devices that lost OIDs to a 20s timeout now complete.
const PollTimeoutSeconds = 25

func (k Kind) Valid() bool {
	switch k {
	case KindICMP, KindSNMP, KindScript:
		return true
	}
	return false
}

type Target struct {
	ID              string          `json:"id"`
	Name            string          `json:"name"`
	Kind            Kind            `json:"kind"`
	Config          json.RawMessage `json:"config"`
	IntervalSeconds int             `json:"interval_seconds"`
	TimeoutSeconds  int             `json:"timeout_seconds"`
	Enabled         bool            `json:"enabled"`
	CorporateID     *string         `json:"corporate_id"`
	// VendorID is the vendor whose link carries this device; nil when none.
	VendorID *string `json:"vendor_id"`
	// CircuitID is the vendor's circuit number (CID) for this device's link.
	CircuitID *string `json:"circuit_id"`
	// SLATargetPct overrides the global SLA target for this device; nil means
	// the global target in app_settings applies.
	SLATargetPct *float64  `json:"sla_target_pct"`
	CreatedAt time.Time `json:"created_at"`
	GeoFields
	// CredentialHost is the olt_credentials.host of the credential a script
	// target references. Resolved by the read-time join, never stored; empty
	// for icmp/snmp and for script targets without a credential.
	CredentialHost string `json:"credential_host,omitempty"`
}

// GeoFields is the IP ownership + country resolved from the local IPinfo Lite
// MMDB. Embedded so they flatten into the target JSON. Nil means "not resolved"
// (hostname, or the database was unavailable at create/update time).
type GeoFields struct {
	IPASN       *string `json:"ip_asn"`
	ASName      *string `json:"as_name"`
	ASDomain    *string `json:"as_domain"`
	CountryCode *string `json:"country_code"`
	Country     *string `json:"country"`
}

// OLTCredential is one OLT host + login. Password is never serialized to JSON
// so it cannot leak through the API; only the poller reads it.
type OLTCredential struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Kind      string    `json:"kind"`
	Host      string    `json:"host"`
	Port      int       `json:"port"`
	Username  string    `json:"username"`
	Password  string    `json:"-"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Metric struct {
	TargetID     string         `json:"target_id"`
	Metric       string         `json:"metric"`
	Display      string         `json:"display,omitempty"`       // human-readable name for the UI
	DisplayValue string         `json:"display_value,omitempty"` // human-readable value (e.g. PSU Fail/OK)
	Value        float64        `json:"value"`
	Labels       map[string]any `json:"labels,omitempty"`
	TS           time.Time      `json:"ts"`
}
