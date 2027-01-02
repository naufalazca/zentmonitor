package models

import (
	"math"
	"testing"
	"time"
)

func fptr(v float64) *float64 { return &v }

func TestBuildSLAReportVerdictsAndBreakdown(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(24 * time.Hour)
	day := int64(24 * 3600)
	policy := DefaultSLASettings()

	report := AvailabilityReport{
		From: from, To: to, RangeSeconds: day,
		Devices: []TargetAvailability{
			{
				TargetID: "ok-dev", Name: "OK", Host: "10.0.0.1", Kind: "snmp",
				AvailabilitySummary: AvailabilitySummary{
					UpSeconds: 86000, DownSeconds: 400, ExcludedDownSeconds: 100, ObservedSeconds: day, CoveragePct: 100,
					UptimePct: fptr(99.54),
				},
				Segments: []AvailabilitySegment{
					{Status: "down", DurationSeconds: 300, SoF: "kita", SLACounted: true},
					{Status: "down", DurationSeconds: 100, SoF: "vendor", SLACounted: true},
					{Status: "down", DurationSeconds: 100, SoF: "pelanggan", SLACounted: false},
					{Status: "down", DurationSeconds: 50, SoF: "", SLACounted: true},
				},
			},
			{
				TargetID: "breach-dev", Name: "BREACH", Host: "10.0.0.2", Kind: "snmp",
				AvailabilitySummary: AvailabilitySummary{
					UpSeconds: 80000, DownSeconds: 6400, ObservedSeconds: day, CoveragePct: 100,
					UptimePct: fptr(92.59),
				},
			},
			{
				TargetID: "nodata-dev", Name: "NODATA", Host: "10.0.0.3", Kind: "snmp",
				AvailabilitySummary: AvailabilitySummary{
					UpSeconds: 5000, ObservedSeconds: 5000, CoveragePct: 12,
					UptimePct: fptr(100),
				},
			},
		},
		Total: AvailabilitySummary{ObservedSeconds: 2*day + 5000, CoveragePct: 80, UptimePct: fptr(99.7)},
	}
	incidents := []Incident{
		{TargetID: "ok-dev"}, {TargetID: "ok-dev"}, {TargetID: "breach-dev"},
	}
	overrides := map[string]float64{"breach-dev": 90}

	out := BuildSLAReport(report, incidents, policy, overrides)
	if out.TargetPct != 99.5 || out.MinCoveragePct != 50 {
		t.Fatalf("target/coverage = %v/%v, want 99.5/50", out.TargetPct, out.MinCoveragePct)
	}
	byID := map[string]SLADevice{}
	for _, d := range out.Devices {
		byID[d.TargetID] = d
	}

	ok := byID["ok-dev"]
	if ok.Status != SLAStatusOK {
		t.Fatalf("ok status = %q", ok.Status)
	}
	if ok.IncidentCount != 2 {
		t.Fatalf("ok incident count = %d, want 2", ok.IncidentCount)
	}
	if ok.SoFBreakdown[SLASoFKita] != 300 || ok.SoFBreakdown[SLASoFVendor] != 100 ||
		ok.SoFBreakdown[SLASoFPelanggan] != 100 || ok.SoFBreakdown[SLASoFUncategorized] != 50 {
		t.Fatalf("breakdown = %+v", ok.SoFBreakdown)
	}
	if ok.TargetOverride {
		t.Fatal("ok-dev should use the global target")
	}

	breach := byID["breach-dev"]
	if breach.Status != SLAStatusOK {
		t.Fatalf("breach-dev with override 90 should be ok, got %q", breach.Status)
	}
	if !breach.TargetOverride || breach.TargetPct != 90 {
		t.Fatalf("breach-dev target = %v override=%v, want 90/true", breach.TargetPct, breach.TargetOverride)
	}
	if breach.UptimePct == nil || math.Abs(*breach.UptimePct-92.59) > 1e-9 {
		t.Fatalf("breach uptime = %v", breach.UptimePct)
	}

	nodata := byID["nodata-dev"]
	if nodata.Status != SLAStatusNoData {
		t.Fatalf("nodata status = %q", nodata.Status)
	}

	if out.Total.DevicesOK != 2 || out.Total.DevicesNoData != 1 || out.Total.DevicesBreach != 0 {
		t.Fatalf("totals = %+v", out.Total)
	}
}

func TestBuildSLAReportBreachWithoutOverride(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(24 * time.Hour)
	report := AvailabilityReport{
		From: from, To: to, RangeSeconds: 86400,
		Devices: []TargetAvailability{{
			TargetID: "d1", Name: "D1",
			AvailabilitySummary: AvailabilitySummary{
				UpSeconds: 80000, DownSeconds: 6400, ObservedSeconds: 86400, CoveragePct: 100,
				UptimePct: fptr(92.59),
			},
		}},
		Total: AvailabilitySummary{ObservedSeconds: 86400, CoveragePct: 100, UptimePct: fptr(92.59)},
	}
	out := BuildSLAReport(report, nil, DefaultSLASettings(), nil)
	if out.Devices[0].Status != SLAStatusBreach {
		t.Fatalf("status = %q, want breach", out.Devices[0].Status)
	}
	if out.Total.Status != SLAStatusBreach || out.Total.DevicesBreach != 1 {
		t.Fatalf("total = %+v", out.Total)
	}
}

func TestDefaultSLASettingsCarryTarget(t *testing.T) {
	def := DefaultSLASettings()
	if def.TargetPct != 99.5 || def.MinCoveragePct != 50 {
		t.Fatalf("defaults = %+v", def)
	}
}
