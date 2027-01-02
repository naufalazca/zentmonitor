package models

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

const slaSettingsKey = "sla"

// SLASettings controls which Segment of Fault (SoF) categories count as SLA
// downtime in availability calculations.
type SLASettings struct {
	CountKita         bool `json:"count_kita"`
	CountVendor       bool `json:"count_vendor"`
	CountPelanggan    bool `json:"count_pelanggan"`
	CountUnclassified bool `json:"count_unclassified"`
	// TargetPct is the global SLA target (uptime percentage a device must
	// reach). Devices with targets.sla_target_pct set override it.
	TargetPct float64 `json:"target_pct"`
	// MinCoveragePct is the observed-time threshold under which a period is
	// reported as "tanpa data" instead of an SLA percentage.
	MinCoveragePct float64 `json:"min_coverage_pct"`
}

// DefaultSLASettings counts our own, vendor, and unclassified outages toward
// SLA while excluding customer-side faults.
func DefaultSLASettings() SLASettings {
	return SLASettings{
		CountKita:         true,
		CountVendor:       true,
		CountPelanggan:    false,
		CountUnclassified: true,
		TargetPct:         99.5,
		MinCoveragePct:    50,
	}
}

// CountsSoF reports whether an outage attributed to sof counts toward SLA
// downtime. An empty or unrecognized value uses CountUnclassified.
func (p SLASettings) CountsSoF(sof string) bool {
	switch sof {
	case "kita":
		return p.CountKita
	case "vendor":
		return p.CountVendor
	case "pelanggan":
		return p.CountPelanggan
	default:
		return p.CountUnclassified
	}
}

// GetSLASettings reads the stored SLA policy, falling back to
// DefaultSLASettings when no row exists yet.
func (s *DB) GetSLASettings(ctx context.Context) (SLASettings, error) {
	var raw []byte
	err := s.pool.QueryRow(ctx, `SELECT value FROM app_settings WHERE key = $1`, slaSettingsKey).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultSLASettings(), nil
	}
	if err != nil {
		return SLASettings{}, err
	}
	// Start from defaults so a row missing newly-added keys stays sane.
	out := DefaultSLASettings()
	if err := json.Unmarshal(raw, &out); err != nil {
		return SLASettings{}, err
	}
	return out, nil
}

// SaveSLASettings upserts the SLA policy and records who changed it.
func (s *DB) SaveSLASettings(ctx context.Context, cfg SLASettings, userID *string) (SLASettings, error) {
	payload, err := json.Marshal(cfg)
	if err != nil {
		return SLASettings{}, err
	}
	var raw []byte
	err = s.pool.QueryRow(ctx, `
		INSERT INTO app_settings (key, value, updated_by, updated_at)
		VALUES ($1, $2::jsonb, $3, now())
		ON CONFLICT (key) DO UPDATE
		SET value = EXCLUDED.value,
		    updated_by = EXCLUDED.updated_by,
		    updated_at = now()
		RETURNING value`,
		slaSettingsKey, payload, userID).Scan(&raw)
	if err != nil {
		return SLASettings{}, err
	}
	var out SLASettings
	if err := json.Unmarshal(raw, &out); err != nil {
		return SLASettings{}, err
	}
	return out, nil
}
