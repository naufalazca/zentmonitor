package models

import (
	"testing"
	"time"
)

func TestSLASettingsCountsSoF(t *testing.T) {
	def := DefaultSLASettings()
	if !def.CountsSoF("kita") {
		t.Fatal("default should count kita")
	}
	if !def.CountsSoF("vendor") {
		t.Fatal("default should count vendor")
	}
	if def.CountsSoF("pelanggan") {
		t.Fatal("default should exclude pelanggan")
	}
	if !def.CountsSoF("") {
		t.Fatal("default should count unclassified")
	}

	custom := SLASettings{
		CountKita:         true,
		CountVendor:       false,
		CountPelanggan:    true,
		CountUnclassified: false,
	}
	if !custom.CountsSoF("kita") || custom.CountsSoF("vendor") || !custom.CountsSoF("pelanggan") || custom.CountsSoF("") {
		t.Fatalf("custom CountsSoF mismatch: %+v", custom)
	}
}

func TestApplySLAPolicyExcludesCustomerFault(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	dayLen := int64(24 * 3600)
	// 20h up, 2h down (kita), 2h down (pelanggan)
	upSec := int64(20 * 3600)
	downKita := int64(2 * 3600)
	downCust := int64(2 * 3600)
	rawDown := downKita + downCust

	report := AvailabilityReport{
		From:         from,
		To:           to,
		RangeSeconds: dayLen,
		Days:         []string{"2026-12-01"},
		Devices: []TargetAvailability{
			{
				TargetID: "t1",
				Segments: []AvailabilitySegment{
					{
						Status:          "down",
						Date:            "2026-12-01",
						Start:           from.Add(2 * time.Hour),
						End:             from.Add(4 * time.Hour),
						DurationSeconds: downKita,
						SoF:             "kita",
					},
					{
						Status:          "down",
						Date:            "2026-12-01",
						Start:           from.Add(6 * time.Hour),
						End:             from.Add(8 * time.Hour),
						DurationSeconds: downCust,
						SoF:             "pelanggan",
					},
				},
				Days: []AvailabilityDay{
					{
						Date:        "2026-12-01",
						UpSeconds:   upSec,
						DownSeconds: rawDown,
						CoveragePct: 100,
						Status:      "down",
						DownEvents:  2,
					},
				},
				AvailabilitySummary: AvailabilitySummary{
					UpSeconds:       upSec,
					DownSeconds:     rawDown,
					ObservedSeconds: dayLen,
					CoveragePct:     100,
				},
			},
		},
	}

	ApplySLAPolicy(&report, DefaultSLASettings(), time.UTC)

	dev := report.Devices[0]
	if !dev.Segments[0].SLACounted {
		t.Fatal("kita segment should count toward SLA")
	}
	if dev.Segments[1].SLACounted {
		t.Fatal("pelanggan segment should be excluded from SLA")
	}
	if dev.DownSeconds != downKita {
		t.Fatalf("DownSeconds = %d, want %d", dev.DownSeconds, downKita)
	}
	if dev.ExcludedDownSeconds != downCust {
		t.Fatalf("ExcludedDownSeconds = %d, want %d", dev.ExcludedDownSeconds, downCust)
	}
	if dev.ObservedSeconds != dayLen {
		t.Fatalf("ObservedSeconds = %d, want %d", dev.ObservedSeconds, dayLen)
	}
	if dev.DowntimePct == nil || *dev.DowntimePct != 8.33 {
		t.Fatalf("DowntimePct = %v, want 8.33", dev.DowntimePct)
	}
	if dev.UptimePct == nil || *dev.UptimePct != 91.67 {
		t.Fatalf("UptimePct = %v, want 91.67", dev.UptimePct)
	}
	day := dev.Days[0]
	if day.DownSeconds != downKita || day.ExcludedDownSeconds != downCust {
		t.Fatalf("day = %+v, want down=%d excluded=%d", day, downKita, downCust)
	}
	if day.UptimePct == nil || *day.UptimePct != 91.67 {
		t.Fatalf("day.UptimePct = %v, want 91.67", day.UptimePct)
	}
	if report.Total.DownSeconds != downKita || report.Total.ExcludedDownSeconds != downCust {
		t.Fatalf("total = %+v, want down=%d excluded=%d", report.Total, downKita, downCust)
	}
	if report.SLAPolicy == nil || report.SLAPolicy.CountPelanggan {
		t.Fatalf("report.SLAPolicy = %+v, want CountPelanggan=false", report.SLAPolicy)
	}
}

func TestApplySLAPolicySplitsAcrossLocalMidnightAndRestoresUp(t *testing.T) {
	jakarta, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, jakarta)
	to := time.Date(2026, 12, 3, 0, 0, 0, 0, jakarta)
	dayLen := int64(24 * 3600)
	// Customer fault crosses midnight: Dec 1 23:00 - Dec 2 01:00 local.
	segStart := time.Date(2026, 12, 1, 23, 0, 0, 0, jakarta)
	segEnd := time.Date(2026, 12, 2, 1, 0, 0, 0, jakarta)

	report := AvailabilityReport{
		From:         from.UTC(),
		To:           to.UTC(),
		RangeSeconds: 2 * dayLen,
		Days:         []string{"2026-12-01", "2026-12-02"},
		Devices: []TargetAvailability{
			{
				TargetID: "t1",
				Segments: []AvailabilitySegment{
					{
						Status:          "down",
						Date:            "2026-12-01",
						Start:           segStart.UTC(),
						End:             segEnd.UTC(),
						DurationSeconds: 7200,
						SoF:             "pelanggan",
					},
				},
				Days: []AvailabilityDay{
					{Date: "2026-12-01", UpSeconds: 23 * 3600, DownSeconds: 3600, CoveragePct: 100, Status: "degraded", DownEvents: 1},
					{Date: "2026-12-02", UpSeconds: 23 * 3600, DownSeconds: 3600, CoveragePct: 100, Status: "degraded", DownEvents: 0},
				},
				AvailabilitySummary: AvailabilitySummary{
					UpSeconds:       46 * 3600,
					DownSeconds:     7200,
					ObservedSeconds: 2 * dayLen,
					CoveragePct:     100,
				},
			},
		},
	}

	ApplySLAPolicy(&report, DefaultSLASettings(), jakarta)

	dev := report.Devices[0]
	if dev.DownSeconds != 0 || dev.ExcludedDownSeconds != 7200 {
		t.Fatalf("dev down=%d excluded=%d, want 0/7200", dev.DownSeconds, dev.ExcludedDownSeconds)
	}
	if dev.UptimePct == nil || *dev.UptimePct != 100 {
		t.Fatalf("dev uptime=%v, want 100", dev.UptimePct)
	}
	for _, day := range dev.Days {
		if day.DownSeconds != 0 || day.ExcludedDownSeconds != 3600 || day.Status != "up" {
			t.Fatalf("day %s = %+v, want down=0 excluded=3600 status=up", day.Date, day)
		}
		if day.UptimePct == nil || *day.UptimePct != 100 {
			t.Fatalf("day %s uptime=%v, want 100", day.Date, day.UptimePct)
		}
	}
}

func TestApplySLAPolicyCustomToggleVendorExcludedCustomerCounted(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(10 * time.Hour)
	report := AvailabilityReport{
		From:         from,
		To:           to,
		RangeSeconds: 36000,
		Days:         []string{"2026-12-01"},
		Devices: []TargetAvailability{
			{
				TargetID: "t1",
				Segments: []AvailabilitySegment{
					{Status: "down", Date: "2026-12-01", Start: from, End: from.Add(time.Hour), DurationSeconds: 3600, SoF: "vendor"},
					{Status: "down", Date: "2026-12-01", Start: from.Add(2 * time.Hour), End: from.Add(4 * time.Hour), DurationSeconds: 7200, SoF: "pelanggan"},
					{Status: "down", Date: "2026-12-01", Start: from.Add(5 * time.Hour), End: from.Add(6 * time.Hour), DurationSeconds: 3600, SoF: ""},
				},
				Days: []AvailabilityDay{
					{Date: "2026-12-01", UpSeconds: 21600, DownSeconds: 14400, CoveragePct: 100, Status: "down", DownEvents: 3},
				},
				AvailabilitySummary: AvailabilitySummary{
					UpSeconds:       21600,
					DownSeconds:     14400,
					ObservedSeconds: 36000,
					CoveragePct:     100,
				},
			},
		},
	}

	policy := SLASettings{
		CountKita:         true,
		CountVendor:       false,
		CountPelanggan:    true,
		CountUnclassified: false,
	}
	ApplySLAPolicy(&report, policy, time.UTC)

	dev := report.Devices[0]
	if dev.Segments[0].SLACounted || !dev.Segments[1].SLACounted || dev.Segments[2].SLACounted {
		t.Fatalf("unexpected SLACounted flags: %+v", dev.Segments)
	}
	if dev.DownSeconds != 7200 || dev.ExcludedDownSeconds != 7200 {
		t.Fatalf("down=%d excluded=%d, want 7200/7200", dev.DownSeconds, dev.ExcludedDownSeconds)
	}
	if dev.UptimePct == nil || *dev.UptimePct != 80 {
		t.Fatalf("uptime=%v, want 80", dev.UptimePct)
	}
}
