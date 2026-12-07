// Package services holds business logic that sits between the HTTP
// controllers and the models (database) layer.
package services

import (
	"encoding/json"
	"fmt"
	"strings"

	"zentmonitor/models"
)

var snmpGroups = map[string]bool{
	"system": true, "cpu": true, "memory": true, "interfaces": true, "health": true,
}

// snmpTargetConfig is the subset of a target's config validated here.
type snmpTargetConfig struct {
	Host       string   `json:"host"`
	Version    string   `json:"version"`
	Community  string   `json:"community"`
	Groups     []string `json:"groups"`
	Interfaces []string `json:"interfaces"`
}

// validateSNMPConfig enforces the fields the SNMP collector relies on. It must
// stay consistent with poller.parseVersion ("", "1", "2c"; v3 rejected).
func validateSNMPConfig(raw json.RawMessage) error {
	var cfg snmpTargetConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return &ValidationError{"config must be valid JSON"}
	}
	if strings.TrimSpace(cfg.Host) == "" {
		return &ValidationError{"snmp host required"}
	}
	switch cfg.Version {
	case "", "1", "2c":
	case "3":
		return &ValidationError{"snmp v3 belum didukung; gunakan v1 atau v2c"}
	default:
		return &ValidationError{fmt.Sprintf("snmp version %q tidak dikenal", cfg.Version)}
	}
	if strings.TrimSpace(cfg.Community) == "" {
		return &ValidationError{"snmp community required"}
	}
	for _, g := range cfg.Groups {
		if !snmpGroups[g] {
			return &ValidationError{fmt.Sprintf("snmp group %q tidak dikenal", g)}
		}
	}
	for _, i := range cfg.Interfaces {
		if strings.TrimSpace(i) == "" {
			return &ValidationError{"snmp interfaces tidak boleh berisi entri kosong"}
		}
	}
	return nil
}

// icmpTargetConfig is the subset of an ICMP target's config validated here.
type icmpTargetConfig struct {
	Host  string `json:"host"`
	Count int    `json:"count"`
	Size  int    `json:"size"`
}

// validateICMPConfig enforces the fields the ICMP collector relies on.
func validateICMPConfig(raw json.RawMessage) error {
	var cfg icmpTargetConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return &ValidationError{"config must be valid JSON"}
	}
	if strings.TrimSpace(cfg.Host) == "" {
		return &ValidationError{"icmp host required"}
	}
	if cfg.Count != 0 && (cfg.Count < 1 || cfg.Count > 20) {
		return &ValidationError{"icmp count harus 1..20"}
	}
	if cfg.Size != 0 && (cfg.Size < 24 || cfg.Size > 65500) {
		return &ValidationError{"icmp size harus 24..65500"}
	}
	return nil
}

// ValidationError signals a bad request (maps to HTTP 400).
type ValidationError struct{ Msg string }

func (e *ValidationError) Error() string { return e.Msg }

func normalizeTarget(t *models.Target) error {
	if t.Name == "" {
		return &ValidationError{"name required"}
	}
	if !t.Kind.Valid() {
		return &ValidationError{"kind must be icmp, snmp or script"}
	}
	if len(t.Config) == 0 {
		t.Config = json.RawMessage(`{}`)
	}
	if !json.Valid(t.Config) {
		return &ValidationError{"config must be valid JSON"}
	}
	// Cadence is not configurable for icmp/snmp: uniform 60s keeps the 1-hour
	// graph dense and lets availability use one gap threshold. Script targets
	// (OLT scrapers) keep their own value because one scrape can run for minutes.
	if t.Kind == models.KindScript {
		if t.IntervalSeconds <= 0 {
			t.IntervalSeconds = 300
		}
	} else {
		t.IntervalSeconds = models.PollIntervalSeconds
	}
	if t.TimeoutSeconds <= 0 {
		t.TimeoutSeconds = 10
	}
	return nil
}
