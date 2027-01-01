package models

import (
	"math"
	"testing"
	"time"
)

func TestTimeWeightedMeanEqualSpacingIsPlainMean(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	points := make([]Metric, 0, 12)
	sum := 0.0
	for i := 0; i < 12; i++ {
		v := float64(100 + i*10)
		// first point 5 min after the window edge, then every 5 min: the lead
		// (5 min) equals the cadence, so every weight is equal.
		points = append(points, Metric{Value: v, TS: from.Add(time.Duration(i+1) * 5 * time.Minute)})
		sum += v
	}
	got, ok := TimeWeightedMean(points, from)
	if !ok {
		t.Fatal("TimeWeightedMean: ok=false")
	}
	if want := sum / 12; math.Abs(got-want) > 1e-9 {
		t.Fatalf("equal spacing avg = %v, want plain mean %v", got, want)
	}
}

func TestTimeWeightedMeanWeightsByGap(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	points := []Metric{
		{Value: 100, TS: from.Add(5 * time.Minute)},
		{Value: 100, TS: from.Add(10 * time.Minute)},
		{Value: 0, TS: from.Add(4*time.Hour + 10*time.Minute)},
	}
	got, ok := TimeWeightedMean(points, from)
	if !ok {
		t.Fatal("TimeWeightedMean: ok=false")
	}
	// 5 m at 100, 5 m at 100, then 4 h at 0 → 60000 / 15000 = 4 Mbps.
	// The plain per-sample mean would be 66.7 — the bug this replaces.
	if math.Abs(got-4) > 1e-9 {
		t.Fatalf("gap-weighted avg = %v, want 4", got)
	}
}

func TestTimeWeightedMeanClipsLongLead(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	// A series that first reports 10 days into a 30-day window must not
	// inherit 10 days of empty lead as one giant sample: the lead is capped at
	// the series' own cadence (5 min).
	points := []Metric{
		{Value: 10, TS: from.Add(10 * 24 * time.Hour)},
		{Value: 10, TS: from.Add(10*24*time.Hour + 5*time.Minute)},
	}
	got, ok := TimeWeightedMean(points, from)
	if !ok || math.Abs(got-10) > 1e-9 {
		t.Fatalf("clipped-lead avg = %v (ok=%v), want 10", got, ok)
	}
}

func TestTimeWeightedMeanNoDurationFallsBack(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	// Duplicate timestamps: no usable interval anywhere → ok=false so the
	// caller keeps its plain mean.
	points := []Metric{{Value: 1, TS: from}, {Value: 2, TS: from}}
	if _, ok := TimeWeightedMean(points, from); ok {
		t.Fatal("duplicate timestamps should report ok=false")
	}
	if _, ok := TimeWeightedMean(nil, from); ok {
		t.Fatal("empty slice should report ok=false")
	}
	// A single point has no interval but is still the best answer available.
	if got, ok := TimeWeightedMean([]Metric{{Value: 7}}, from); !ok || got != 7 {
		t.Fatalf("single point = %v (ok=%v), want 7", got, ok)
	}
}

func TestTimeWeightedAveragesMatchesSeriesAndKeepsMinMax(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	points := []Metric{
		// newest-first like the SQL query returns
		{Metric: "ifInOctets", Labels: map[string]any{"ifIndex": "12"}, Value: 0, TS: from.Add(4*time.Hour + 10*time.Minute)},
		{Metric: "ifInOctets", Labels: map[string]any{"ifIndex": "12"}, Value: 100, TS: from.Add(10 * time.Minute)},
		{Metric: "ifInOctets", Labels: map[string]any{"ifIndex": "12"}, Value: 100, TS: from.Add(5 * time.Minute)},
		// numeric ifIndex arrives as float64 from JSON
		{Metric: "ifOutOctets", Labels: map[string]any{"ifIndex": float64(7)}, Value: 5, TS: from.Add(5 * time.Minute)},
		{Metric: "hrProcessorLoad", Labels: map[string]any{"name": "cpu"}, Value: 40, TS: from.Add(5 * time.Minute)},
		{Metric: "mtxrOpticalRxPower", Labels: map[string]any{"pon_id": "1", "onu_id": "2"}, Value: -20, TS: from.Add(5 * time.Minute)},
	}
	stats := []SeriesStats{
		{Metric: "ifInOctets", SeriesID: "12", Min: 0, Max: 100, Avg: 66.7, Count: 3},
		{Metric: "ifOutOctets", SeriesID: "7", Min: 5, Max: 5, Avg: 5, Count: 1},
		{Metric: "hrProcessorLoad", SeriesID: "cpu", Min: 40, Max: 40, Avg: 40, Count: 1},
		{Metric: "mtxrOpticalRxPower", SeriesID: "1|2|mtxrOpticalRxPower", Min: -20, Max: -20, Avg: -20, Count: 1},
		// no points returned for this series → SQL avg survives as fallback
		{Metric: "ifInOctets", SeriesID: "99", Min: 1, Max: 4, Avg: 2.5, Count: 2},
	}
	TimeWeightedAverages(points, stats, from)

	if math.Abs(stats[0].Avg-4) > 1e-9 {
		t.Fatalf("ifInOctets avg = %v, want 4", stats[0].Avg)
	}
	if stats[0].Min != 0 || stats[0].Max != 100 || stats[0].Count != 3 {
		t.Fatalf("min/max/count must be untouched: %+v", stats[0])
	}
	if stats[1].Avg != 5 || stats[2].Avg != 40 || stats[3].Avg != -20 {
		t.Fatalf("other series got the wrong avg: %+v", stats[1:4])
	}
	if stats[4].Avg != 2.5 || stats[4].Count != 2 {
		t.Fatalf("series without points must keep the SQL fallback: %+v", stats[4])
	}
}

func TestSeriesIDOfMirrorsSeriesIdentityExpr(t *testing.T) {
	cases := []struct {
		name  string
		label map[string]any
		want  string
	}{
		{"ifIndex wins over name", map[string]any{"ifIndex": "12", "name": "x"}, "12"},
		{"ifIndex as json number", map[string]any{"ifIndex": float64(12)}, "12"},
		{"pon/onu include the metric", map[string]any{"pon_id": "1", "onu_id": "2"}, "1|2|metric"},
		{"missing onu_id is empty", map[string]any{"pon_id": "1"}, "1||metric"},
		{"named gauge", map[string]any{"name": "cpu"}, "cpu"},
		{"no identity", map[string]any{"group": "system"}, ""},
	}
	for _, tc := range cases {
		got := seriesIDOf(Metric{Metric: "metric", Labels: tc.label})
		if got != tc.want {
			t.Fatalf("%s: seriesIDOf = %q, want %q", tc.name, got, tc.want)
		}
	}
}
