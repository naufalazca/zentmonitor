package controllers

import (
	"strings"
	"testing"
	"time"

	"zentmonitor/models"
)

func TestFormatBytesReport(t *testing.T) {
	cases := []struct {
		in   float64
		want string
	}{
		{0, "0 B"},
		{512, "512 B"},
		{1536, "1.5 KB"},
		{1024 * 1024, "1 MB"},
		{150 * 1024 * 1024, "150 MB"},
		{2.5 * 1024 * 1024 * 1024, "2.5 GB"},
		{1024 * 1024 * 1024 * 1024 * 1024.0, "1 PB"},
	}
	for _, tc := range cases {
		if got := formatBytesReport(tc.in); got != tc.want {
			t.Fatalf("formatBytesReport(%v) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

// buildTrafficPDF must render a valid PDF from plain data with no logo file and
// no database, including the empty-usage branch.
func TestBuildTrafficPDF(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	rep := trafficReport{
		Company:  "PT. Mampang Daya Saba",
		LogoPath: "does-not-exist.png",
		Target:   models.Target{ID: "t1", Name: "OLT Cempaka", Kind: "snmp"},
		From:     from,
		To:       from.Add(24 * time.Hour),
		Loc:      time.UTC,
		Usage: []models.TrafficUsage{
			{IfIndex: "1", Name: "sfp-sfpplus1", DownloadBytes: 12.5 * 1024 * 1024 * 1024, UploadBytes: 3 * 1024 * 1024 * 1024},
		},
		Series: []trafficChart{{
			Label: "sfp-sfpplus1",
			Download: []trafficPoint{
				{TS: from, Value: 12e6},
				{TS: from.Add(12 * time.Hour), Value: 30e6},
			},
			Upload: []trafficPoint{
				{TS: from, Value: 3e6},
				{TS: from.Add(12 * time.Hour), Value: 7e6},
			},
		}},
	}
	b, err := buildTrafficPDF(rep)
	if err != nil {
		t.Fatalf("buildTrafficPDF: %v", err)
	}
	if !strings.HasPrefix(string(b[:5]), "%PDF-") {
		t.Fatalf("not a PDF: %q", b[:5])
	}
	if len(b) < 800 {
		t.Fatalf("pdf too small: %d bytes", len(b))
	}

	rep.Usage = nil
	rep.Series = nil
	if _, err := buildTrafficPDF(rep); err != nil {
		t.Fatalf("buildTrafficPDF (empty): %v", err)
	}
}

func TestBuildTrafficSeries(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	points := []models.Metric{
		{Metric: "ifInOctets", Value: 100, Labels: map[string]any{"ifIndex": "1", "name": "wan"}, TS: t0},
		{Metric: "ifOutOctets", Value: 50, Labels: map[string]any{"ifIndex": "1", "name": "wan"}, TS: t0},
		{Metric: "ifInOctets", Value: 200, Labels: map[string]any{"ifIndex": "2"}, TS: t0},
	}
	series := buildTrafficSeries(points, []string{"1"})
	if len(series) != 1 {
		t.Fatalf("want 1 chart for filtered interface, got %d", len(series))
	}
	if series[0].Label != "wan" || len(series[0].Download) != 1 || len(series[0].Upload) != 1 {
		t.Fatalf("unexpected series: %+v", series[0])
	}
	if all := buildTrafficSeries(points, nil); len(all) != 2 {
		t.Fatalf("empty filter should keep every interface, got %d", len(all))
	}
}

func TestTrafficFilename(t *testing.T) {
	jakarta, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}
	from := time.Date(2026, 12, 7, 18, 30, 0, 0, time.UTC)
	target := models.Target{
		ID:     "t1",
		Name:   "device-10.66.3.1",
		Config: []byte(`{"host":"10.66.3.1"}`),
	}
	cases := []struct {
		usage []models.TrafficUsage
		want  string
	}{
		{nil, "traffic-10.66.3.1-0-interface-20261208.pdf"},
		{[]models.TrafficUsage{{IfIndex: "5", Name: "2509 - FS"}}, "traffic-10.66.3.1-2509---FS-20261208.pdf"},
		{[]models.TrafficUsage{{IfIndex: "5"}}, "traffic-10.66.3.1-interface-5-20261208.pdf"},
		{[]models.TrafficUsage{{Name: "a"}, {Name: "b"}}, "traffic-10.66.3.1-2-interface-20261208.pdf"},
	}
	for _, tc := range cases {
		if got := trafficFilename(target, tc.usage, from, jakarta); got != tc.want {
			t.Fatalf("trafficFilename(%v) = %q, want %q", tc.usage, got, tc.want)
		}
	}
	// A hostless target falls back to the device name.
	if got := trafficFilename(models.Target{ID: "t9", Name: "OLT Cempaka"}, nil, from, jakarta); got != "traffic-OLT-Cempaka-0-interface-20261208.pdf" {
		t.Fatalf("hostless fallback = %q", got)
	}
}

func TestTrafficRateStats(t *testing.T) {
	if got := trafficRateStatsOf(nil); got != (trafficRateStats{}) {
		t.Fatalf("empty series = %+v, want zeros", got)
	}
	points := make([]trafficPoint, 0, 20)
	for i := 0; i < 20; i++ {
		points = append(points, trafficPoint{Value: float64(i + 1)})
	}
	got := trafficRateStatsOf(points)
	if got.Peak != 20 || got.Avg != 10.5 || got.P95 != 19 {
		t.Fatalf("stats = %+v, want peak 20 avg 10.5 p95 19", got)
	}
}

func TestCombinedRateStats(t *testing.T) {
	got := combinedRateStats(
		trafficRateStats{Peak: 100e6, Avg: 10e6, P95: 80e6},
		trafficRateStats{Peak: 150e6, Avg: 5e6, P95: 60e6},
	)
	if got.Peak != 150e6 || got.Avg != 15e6 || got.P95 != 80e6 {
		t.Fatalf("combined = %+v", got)
	}
}

func TestFormatRateCell(t *testing.T) {
	cases := []struct {
		in   float64
		want string
	}{
		{0, "0"},
		{500, "500 "},
		{650e6, "650 M"},
		{1.2e9, "1.2 G"},
		{1024e6, "1 G"},
	}
	for _, tc := range cases {
		if got := formatRateCell(tc.in); got != tc.want {
			t.Fatalf("formatRateCell(%v) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestNiceRateStep(t *testing.T) {
	// Every tick is a multiple of the step, so it prints as a whole number in
	// the step's own scale.
	cases := []struct {
		peak  float64
		lines int
		want  float64
	}{
		{0, 5, 1},
		{4e6, 5, 1e6},
		{7e6, 5, 2e6},
		{1.5e7, 5, 5e6},
		{4.5e7, 5, 1e7},
	}
	for _, tc := range cases {
		if got := niceRateStep(tc.peak, tc.lines); got != tc.want {
			t.Fatalf("niceRateStep(%v,%d) = %v, want %v", tc.peak, tc.lines, got, tc.want)
		}
	}
}

func TestRateAxisScale(t *testing.T) {
	cases := []struct {
		step      float64
		wantScale float64
		wantUnit  string
	}{
		{1e7, 1e6, "Mbps"},
		{5e5, 1e3, "kbps"},
		{2e9, 1e9, "Gbps"},
		{500, 1, "bps"},
	}
	for _, tc := range cases {
		scale, unit := rateAxisScale(tc.step)
		if scale != tc.wantScale || unit != tc.wantUnit {
			t.Fatalf("rateAxisScale(%v) = %v, %q; want %v, %q", tc.step, scale, unit, tc.wantScale, tc.wantUnit)
		}
	}
}
