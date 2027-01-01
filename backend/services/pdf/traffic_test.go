package pdf

import (
	"math"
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

// BuildTraffic must render a valid PDF from plain data with no logo file and
// no database, including the empty-usage branch.
func TestBuildTraffic(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	rep := TrafficReport{
		Company:  "PT. Mampang Daya Saba",
		LogoPath: "does-not-exist.png",
		Target:   models.Target{ID: "t1", Name: "OLT Cempaka", Kind: "snmp"},
		From:     from,
		To:       from.Add(24 * time.Hour),
		Loc:      time.UTC,
		Usage: []models.TrafficUsage{
			{IfIndex: "1", Name: "sfp-sfpplus1", DownloadBytes: 12.5 * 1024 * 1024 * 1024, UploadBytes: 3 * 1024 * 1024 * 1024},
		},
		Series: []TrafficChart{{
			Label: "sfp-sfpplus1",
			Download: []TrafficPoint{
				{TS: from, Value: 12e6},
				{TS: from.Add(12 * time.Hour), Value: 30e6},
			},
			Upload: []TrafficPoint{
				{TS: from, Value: 3e6},
				{TS: from.Add(12 * time.Hour), Value: 7e6},
			},
		}},
	}
	b, err := BuildTraffic(rep)
	if err != nil {
		t.Fatalf("BuildTraffic: %v", err)
	}
	if !strings.HasPrefix(string(b[:5]), "%PDF-") {
		t.Fatalf("not a PDF: %q", b[:5])
	}
	if len(b) < 800 {
		t.Fatalf("pdf too small: %d bytes", len(b))
	}

	// Multi-interface report exercises the ranking table + multiple cards + pagination.
	rep.Usage = append(rep.Usage,
		models.TrafficUsage{IfIndex: "2", Name: "ether1 - WAN Backup", DownloadBytes: 2.1 * 1024 * 1024 * 1024, UploadBytes: 0.9 * 1024 * 1024 * 1024},
		models.TrafficUsage{IfIndex: "3", Name: "vlan200 - Pelanggan dengan Nama Panjang Sekali untuk Menguji Pembungkusan Judul Kartu", DownloadBytes: 512 * 1024 * 1024, UploadBytes: 128 * 1024 * 1024},
	)
	rep.Series = append(rep.Series,
		TrafficChart{
			Label: "ether1 - WAN Backup",
			Download: []TrafficPoint{
				{TS: from, Value: 8e6},
				{TS: from.Add(6 * time.Hour), Value: 18e6},
				{TS: from.Add(18 * time.Hour), Value: 11e6},
			},
			Upload: []TrafficPoint{
				{TS: from, Value: 2e6},
				{TS: from.Add(6 * time.Hour), Value: 5e6},
				{TS: from.Add(18 * time.Hour), Value: 4e6},
			},
		},
	)
	if mb, err := BuildTraffic(rep); err != nil {
		t.Fatalf("BuildTraffic (multi): %v", err)
	} else if !strings.HasPrefix(string(mb[:5]), "%PDF-") {
		t.Fatalf("multi not a PDF: %q", mb[:5])
	}

	// Series-only interface (no matching usage row) must still render cleanly.
	rep.Usage = nil
	rep.Series = []TrafficChart{{Label: "orphan-if", Download: []TrafficPoint{{TS: from, Value: 1.5e9}, {TS: from.Add(time.Hour), Value: 1.2e9}}}}
	if _, err := BuildTraffic(rep); err != nil {
		t.Fatalf("BuildTraffic (series-only): %v", err)
	}

	rep.Usage = nil
	rep.Series = nil
	if _, err := BuildTraffic(rep); err != nil {
		t.Fatalf("BuildTraffic (empty): %v", err)
	}
}

func TestBuildSeries(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	points := []models.Metric{
		{Metric: "ifInOctets", Value: 100, Labels: map[string]any{"ifIndex": "1", "name": "wan"}, TS: t0},
		{Metric: "ifOutOctets", Value: 50, Labels: map[string]any{"ifIndex": "1", "name": "wan"}, TS: t0},
		{Metric: "ifInOctets", Value: 200, Labels: map[string]any{"ifIndex": "2"}, TS: t0},
	}
	series := BuildSeries(points, []string{"1"})
	if len(series) != 1 {
		t.Fatalf("want 1 chart for filtered interface, got %d", len(series))
	}
	if series[0].Label != "wan" || len(series[0].Download) != 1 || len(series[0].Upload) != 1 {
		t.Fatalf("unexpected series: %+v", series[0])
	}
	if series[0].IfIndex != "1" {
		t.Fatalf("IfIndex = %q, want the interface id so raw extremes can be attached", series[0].IfIndex)
	}
	if all := BuildSeries(points, nil); len(all) != 2 {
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
		if got := TrafficFilename(target, tc.usage, from, jakarta); got != tc.want {
			t.Fatalf("TrafficFilename(%v) = %q, want %q", tc.usage, got, tc.want)
		}
	}
	// A hostless target falls back to the device name.
	if got := TrafficFilename(models.Target{ID: "t9", Name: "OLT Cempaka"}, nil, from, jakarta); got != "traffic-OLT-Cempaka-0-interface-20261208.pdf" {
		t.Fatalf("hostless fallback = %q", got)
	}
}

func TestTrafficRateStats(t *testing.T) {
	if got := trafficRateStatsOf(nil, time.Time{}); got != (TrafficRateStats{}) {
		t.Fatalf("empty series = %+v, want zeros", got)
	}
	points := make([]TrafficPoint, 0, 20)
	for i := 0; i < 20; i++ {
		points = append(points, TrafficPoint{Value: float64(i + 1)})
	}
	got := trafficRateStatsOf(points, time.Time{})
	if got.Peak != 20 || got.Avg != 10.5 || got.P95 != 19 {
		t.Fatalf("stats = %+v, want peak 20 avg 10.5 p95 19", got)
	}

	// Time-weighted: a long interval must dominate the mean, not count as one
	// vote. 10 m at 10 Mbps, 10 m at 20 Mbps, then 2 h at 4 Mbps →
	// (10*600 + 20*600 + 4*7200) / 8400 = 5.5714 Mbps (plain mean: 11.33).
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	spaced := []TrafficPoint{
		{TS: from.Add(10 * time.Minute), Value: 10},
		{TS: from.Add(20 * time.Minute), Value: 20},
		{TS: from.Add(2*time.Hour + 20*time.Minute), Value: 4},
	}
	got = trafficRateStatsOf(spaced, from)
	if want := (10*600.0 + 20*600.0 + 4*7200.0) / 8400.0; math.Abs(got.Avg-want) > 1e-9 {
		t.Fatalf("weighted avg = %v, want %v", got.Avg, want)
	}

	// Raw-sample extremes override Peak/P95; Avg stays the time-weighted mean.
	st := trafficRateStats(spaced, from, &TrafficExtremes{Peak: 99, P95: 88})
	if st.Peak != 99 || st.P95 != 88 {
		t.Fatalf("extremes override = %+v, want peak 99 p95 88", st)
	}
	if want := (10*600.0 + 20*600.0 + 4*7200.0) / 8400.0; math.Abs(st.Avg-want) > 1e-9 {
		t.Fatalf("avg with extremes = %v, want %v", st.Avg, want)
	}
}

func TestDominantRate(t *testing.T) {
	cases := []struct {
		dl, ul  float64
		wantVal float64
		wantTag string
	}{
		{0, 0, 0, ""},
		{1.4e9, 380e6, 1.4e9, "DL"},
		{200e6, 450e6, 450e6, "UL"},
		{500e6, 500e6, 500e6, "DL/UL"},
	}
	for _, tc := range cases {
		val, tag := dominantRate(tc.dl, tc.ul)
		if val != tc.wantVal || tag != tc.wantTag {
			t.Fatalf("dominantRate(%v,%v) = (%v, %q); want (%v, %q)", tc.dl, tc.ul, val, tag, tc.wantVal, tc.wantTag)
		}
	}
}

func TestFormatRateCell(t *testing.T) {
	cases := []struct {
		in   float64
		want string
	}{
		{0, "0 bps"},
		{500, "500 bps"},
		{1500, "1.5 kbps"},
		{45.3e6, "45.3 Mbps"},
		{650e6, "650 Mbps"},
		{1.2e9, "1.2 Gbps"},
		{1.024e9, "1.02 Gbps"},
		{1.42e9, "1.42 Gbps"},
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
