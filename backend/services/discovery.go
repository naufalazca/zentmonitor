package services

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"zentmonitor/poller"
	"zentmonitor/snmpoid"
)

// DiscoveryRequest is the POST /api/discover body.
type DiscoveryRequest struct {
	Host           string `json:"host"`
	Port           uint16 `json:"port"`
	Version        string `json:"version"`
	Community      string `json:"community"`
	Profile        string `json:"profile"`
	TimeoutSeconds int    `json:"timeout_seconds"`
}

// DiscoveryError is a user-facing discovery failure. It is never a 5xx; the
// controller always replies HTTP 200 with ok:false.
type DiscoveryError struct {
	Message string `json:"error"`
	Hint    string `json:"hint"`
}

func (e *DiscoveryError) Error() string { return e.Message }

// DiscoveryService runs one-shot SNMP discovery; it persists nothing.
type DiscoveryService struct{}

func NewDiscoveryService() *DiscoveryService { return &DiscoveryService{} }

// Discover probes the device and returns either a result or a friendly error.
func (s *DiscoveryService) Discover(ctx context.Context, req DiscoveryRequest) (poller.DiscoveryResult, *DiscoveryError) {
	if strings.TrimSpace(req.Host) == "" {
		return poller.DiscoveryResult{}, &DiscoveryError{
			Message: "host wajib diisi",
			Hint:    "Masukkan IP atau hostname perangkat.",
		}
	}
	if req.Profile != "" {
		if _, ok := snmpoid.ProfileFor(req.Profile); !ok {
			return poller.DiscoveryResult{}, &DiscoveryError{
				Message: fmt.Sprintf("profil %q tidak dikenal", req.Profile),
				Hint:    "Pilih auto, atau salah satu: " + profileNames(),
			}
		}
	}
	res, err := poller.Discover(ctx, poller.DiscoverRequest{
		Host:           req.Host,
		Port:           req.Port,
		Version:        req.Version,
		Community:      req.Community,
		Profile:        req.Profile,
		TimeoutSeconds: req.TimeoutSeconds,
	})
	if err != nil {
		return poller.DiscoveryResult{}, friendlyDiscoveryError(err)
	}
	return res, nil
}

func profileNames() string {
	ps := snmpoid.Profiles()
	names := make([]string, 0, len(ps))
	for _, p := range ps {
		names = append(names, p.Vendor)
	}
	if len(names) == 0 {
		return "(tidak ada)"
	}
	return strings.Join(names, ", ")
}

// friendlyDiscoveryError maps low-level SNMP/network errors to actionable hints.
// This is the highest-value UX piece: timeout/no-response dominates real-world
// failures (SNMP disabled, wrong community, UDP/161 blocked).
func friendlyDiscoveryError(err error) *DiscoveryError {
	msg := strings.ToLower(err.Error())
	switch {
	case errors.Is(err, context.DeadlineExceeded),
		strings.Contains(msg, "timeout"),
		strings.Contains(msg, "timed out"),
		strings.Contains(msg, "no response"):
		return &DiscoveryError{
			Message: "snmp timeout",
			Hint:    "Pastikan SNMP aktif, community benar, firewall UDP/161 terbuka, dan device bisa di-ping.",
		}
	case strings.Contains(msg, "no such host"),
		strings.Contains(msg, "connection refused"),
		strings.Contains(msg, "network is unreachable"),
		strings.Contains(msg, "i/o timeout"),
		strings.Contains(msg, "dial"):
		return &DiscoveryError{
			Message: "host tidak terjangkau",
			Hint:    "Cek IP/hostname perangkat dan pastikan device bisa di-ping.",
		}
	case strings.Contains(msg, "v3 not supported"):
		return &DiscoveryError{
			Message: "SNMP v3 belum didukung",
			Hint:    "Gunakan SNMP v1 atau v2c.",
		}
	}
	return &DiscoveryError{
		Message: err.Error(),
		Hint:    "Pastikan SNMP aktif, community benar, dan firewall UDP/161 terbuka.",
	}
}
