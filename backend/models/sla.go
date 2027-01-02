package models

import (
	"context"
	"time"
)

// SLA verdicts per device and for the fleet.
const (
	SLAStatusOK     = "ok"
	SLAStatusBreach = "breach"
	SLAStatusNoData = "nodata"
)

// SoF breakdown keys. "uncategorized" collects down time without a recorded
// Segment of Fault (no RFO, or an RFO whose SoF is still empty).
const (
	SLASoFKita          = "kita"
	SLASoFVendor        = "vendor"
	SLASoFPelanggan     = "pelanggan"
	SLASoFUncategorized = "uncategorized"
)

// SLADevice is one device's SLA verdict for the requested period. All numbers
// are policy-adjusted (ApplySLAPolicy): DownSeconds counts only downtime that
// the active SoF policy scores against SLA; ExcludedDownSeconds is downtime
// removed from the penalty.
type SLADevice struct {
	TargetID      string    `json:"target_id"`
	Name          string    `json:"name"`
	Host          string    `json:"host"`
	Kind          string    `json:"kind"`
	TargetPct     float64   `json:"target_pct"`
	TargetOverride bool     `json:"target_override"`
	Status        string    `json:"status"`
	UptimePct     *float64  `json:"uptime_pct"`
	DownSeconds   int64     `json:"down_seconds"`
	ExcludedDownSeconds int64 `json:"excluded_down_seconds"`
	ObservedSeconds     int64 `json:"observed_seconds"`
	CoveragePct         float64 `json:"coverage_pct"`
	// IncidentCount is the number of operator-recorded incidents whose span
	// overlaps the period for this device.
	IncidentCount int `json:"incident_count"`
	// SoFBreakdown splits the device's raw down time (counted + excluded) by
	// fault owner. Always carries the four canonical keys.
	SoFBreakdown map[string]int64 `json:"sof_breakdown"`
	// Days is the same per-day strip the availability report returns, so the
	// SLA page can draw a day cell without a second request.
	Days []AvailabilityDay `json:"days"`
}

// SLATotal is the fleet aggregate. Percentages come from the policy-adjusted
// device-seconds sums the availability pipeline already computed.
type SLATotal struct {
	AvailabilitySummary
	TargetPct     float64 `json:"target_pct"`
	Status        string  `json:"status"`
	DevicesOK     int     `json:"devices_ok"`
	DevicesBreach int     `json:"devices_breach"`
	DevicesNoData int     `json:"devices_nodata"`
}

// SLAReport is the response of GET /api/sla.
type SLAReport struct {
	From           time.Time     `json:"from"`
	To             time.Time     `json:"to"`
	Timezone       string        `json:"timezone"`
	RangeSeconds   int64         `json:"range_seconds"`
	TargetPct      float64       `json:"target_pct"`
	MinCoveragePct float64       `json:"min_coverage_pct"`
	SLAPolicy      *SLASettings  `json:"sla_policy,omitempty"`
	Total          SLATotal      `json:"total"`
	Devices        []SLADevice   `json:"devices"`
}

// slaVerdict maps a device's policy-adjusted uptime to a verdict. A period
// without enough observed time is "nodata" rather than a manufactured 100%.
func slaVerdict(uptimePct *float64, coveragePct, targetPct, minCoveragePct float64) string {
	if uptimePct == nil || coveragePct < minCoveragePct {
		return SLAStatusNoData
	}
	if *uptimePct < targetPct {
		return SLAStatusBreach
	}
	return SLAStatusOK
}

// BuildSLAReport turns an already policy-adjusted availability report into an
// SLA report. overrides maps target_id -> per-device target (targets.sla_target_pct);
// a missing entry falls back to the global policy target.
func BuildSLAReport(report AvailabilityReport, incidents []Incident, policy SLASettings, overrides map[string]float64) SLAReport {
	if policy.TargetPct <= 0 {
		policy.TargetPct = DefaultSLASettings().TargetPct
	}
	if policy.MinCoveragePct <= 0 {
		policy.MinCoveragePct = DefaultSLASettings().MinCoveragePct
	}
	incByTarget := make(map[string]int, len(incidents))
	for _, inc := range incidents {
		incByTarget[inc.TargetID]++
	}

	out := SLAReport{
		From:           report.From,
		To:             report.To,
		Timezone:       report.Timezone,
		RangeSeconds:   report.RangeSeconds,
		TargetPct:      policy.TargetPct,
		MinCoveragePct: policy.MinCoveragePct,
		Devices:        make([]SLADevice, 0, len(report.Devices)),
	}
	p := policy
	out.SLAPolicy = &p

	for _, dev := range report.Devices {
		target := policy.TargetPct
		_, override := overrides[dev.TargetID]
		if override {
			target = overrides[dev.TargetID]
		}
		breakdown := map[string]int64{
			SLASoFKita:          0,
			SLASoFVendor:        0,
			SLASoFPelanggan:     0,
			SLASoFUncategorized: 0,
		}
		for _, seg := range dev.Segments {
			if seg.Status != "down" {
				continue
			}
			switch seg.SoF {
			case SLASoFKita:
				breakdown[SLASoFKita] += seg.DurationSeconds
			case SLASoFVendor:
				breakdown[SLASoFVendor] += seg.DurationSeconds
			case SLASoFPelanggan:
				breakdown[SLASoFPelanggan] += seg.DurationSeconds
			default:
				breakdown[SLASoFUncategorized] += seg.DurationSeconds
			}
		}
		status := slaVerdict(dev.UptimePct, dev.CoveragePct, target, policy.MinCoveragePct)
		out.Devices = append(out.Devices, SLADevice{
			TargetID:            dev.TargetID,
			Name:                dev.Name,
			Host:                dev.Host,
			Kind:                dev.Kind,
			TargetPct:           target,
			TargetOverride:      override,
			Status:              status,
			UptimePct:           dev.UptimePct,
			DownSeconds:         dev.DownSeconds,
			ExcludedDownSeconds: dev.ExcludedDownSeconds,
			ObservedSeconds:     dev.ObservedSeconds,
			CoveragePct:         dev.CoveragePct,
			IncidentCount:       incByTarget[dev.TargetID],
			SoFBreakdown:        breakdown,
			Days:                dev.Days,
		})
		switch status {
		case SLAStatusOK:
			out.Total.DevicesOK++
		case SLAStatusBreach:
			out.Total.DevicesBreach++
		default:
			out.Total.DevicesNoData++
		}
	}

	out.Total.AvailabilitySummary = report.Total
	out.Total.TargetPct = policy.TargetPct
	out.Total.Status = slaVerdict(report.Total.UptimePct, report.Total.CoveragePct, policy.TargetPct, policy.MinCoveragePct)
	return out
}

// TargetSLAOverrides returns only the devices that carry a per-device SLA
// target, so the SLA builder can stay a pure function. corporateID scopes reads
// to one corporate (client role); empty means global.
func (s *DB) TargetSLAOverrides(ctx context.Context, corporateID string) (map[string]float64, error) {
	query := `SELECT id, sla_target_pct FROM targets WHERE sla_target_pct IS NOT NULL`
	args := []any{}
	if corporateID != "" {
		query += ` AND corporate_id = $1::uuid`
		args = append(args, corporateID)
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]float64)
	for rows.Next() {
		var id string
		var pct float64
		if err := rows.Scan(&id, &pct); err != nil {
			return nil, err
		}
		out[id] = pct
	}
	return out, rows.Err()
}
