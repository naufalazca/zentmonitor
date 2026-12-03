package models

import (
	"strings"
	"testing"
	"time"
)

// The availability sample query must fetch the last sample before the range
// (initial state), all in-range samples, filter to icmp.up, use an exclusive
// upper bound, and fold corporate scope into both halves so metadata and rows
// stay inside one corporate.
func TestAvailabilitySamplesQuery(t *testing.T) {
	q, scoped := availabilitySamplesQuery("")
	if scoped {
		t.Fatal("no corporate id must not scope")
	}
	lower := strings.ToLower(q)
	for _, want := range []string{
		"metric = 'icmp.up'",
		"ts < $1::timestamptz",
		"ts >= $1::timestamptz and ts < $2::timestamptz",
		"distinct on (target_id)",
		"order by target_id, ts desc",
	} {
		if !strings.Contains(lower, want) {
			t.Fatalf("query missing %q:\n%s", want, q)
		}
	}
	if strings.Contains(lower, "corporate_id") {
		t.Fatalf("unscoped query must not reference corporate_id:\n%s", q)
	}

	q, scoped = availabilitySamplesQuery("f8bbf7d4-1e38-4739-943d-908fccd29603")
	if !scoped {
		t.Fatal("corporate id must scope")
	}
	if got := strings.Count(q, "target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)"); got != 2 {
		t.Fatalf("corporate scope must apply to both sample halves, got %d:\n%s", got, q)
	}
}

func TestSegmentStatus(t *testing.T) {
	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(time.Hour)
	min := time.Minute
	interval := 10 * time.Minute
	sample := func(offset time.Duration, up bool) upSample {
		return upSample{ts: from.Add(offset), up: up}
	}

	tests := []struct {
		name     string
		samples  []upSample
		wantUp   time.Duration
		wantDown time.Duration
	}{
		{
			name:     "down then up transition",
			samples:  []upSample{sample(20*min, false), sample(30*min, true)},
			wantUp:   30 * min,
			wantDown: 10 * min,
		},
		{
			// First-ever sample is up: leading unobserved minutes belong to up and
			// the trailing edge extends to the range end, so a healthy device reads
			// as full coverage, not a missing bar.
			name:    "first up sample backfills leading gap",
			samples: []upSample{sample(10*min, true)},
			wantUp:  60 * min,
		},
		{
			// First-ever sample is down: do NOT backfill, the leading window stays
			// unknown because inventing downtime would be wrong.
			name:     "first down sample does not backfill",
			samples:  []upSample{sample(40*min, false)},
			wantDown: 20 * min,
		},
		{
			name:     "sample before range sets initial state, clipped at from",
			samples:  []upSample{sample(-5*min, true), sample(15*min, false)},
			wantUp:   15 * min,
			wantDown: 20 * min,
		},
		{
			name:    "gap within 2x interval stays classified",
			samples: []upSample{sample(0, true), sample(20*min, true)},
			wantUp:  60 * min,
		},
		{
			name:    "gap over 2x interval goes unknown",
			samples: []upSample{sample(0, true), sample(40*min, true)},
			wantUp:  40 * min,
		},
		{
			// A trailing up sample with nothing after it extends to the range end:
			// a device that is healthy now reads full, not a stale-gap bar.
			name:    "last up sample extends to range end",
			samples: []upSample{sample(0, true)},
			wantUp:  60 * min,
		},
		{
			// A trailing down sample does NOT extend: a silent device stays capped
			// at 2x interval, and the rest stays unknown.
			name:     "last down sample capped at 2x interval",
			samples:  []upSample{sample(0, false)},
			wantDown: 20 * min,
		},
		{
			name:     "up then down clipped at to",
			samples:  []upSample{sample(45*min, true), sample(50*min, false)},
			wantUp:   50 * min,
			wantDown: 10 * min,
		},
		{
			name:     "no samples is fully unknown",
			samples:  nil,
			wantUp:   0,
			wantDown: 0,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			up, down := segmentStatus(normalizeSamples(tc.samples), from, to, interval)
			if up != tc.wantUp || down != tc.wantDown {
				t.Fatalf("got up=%v down=%v; want up=%v down=%v", up, down, tc.wantUp, tc.wantDown)
			}
		})
	}
}

func TestAvailabilitySegments(t *testing.T) {
	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(time.Hour)
	min := time.Minute
	interval := 10 * time.Minute
	sample := func(offset time.Duration, up bool) upSample {
		return upSample{ts: from.Add(offset), up: up}
	}

	tests := []struct {
		name     string
		samples  []upSample
		wantUp   time.Duration
		wantDown time.Duration
		want     []AvailabilitySegment
	}{
		{
			name:     "down then up transition",
			samples:  []upSample{sample(20*min, false), sample(30*min, true)},
			wantUp:   30 * min,
			wantDown: 10 * min,
			want: []AvailabilitySegment{
				{Status: "unknown", Start: from, End: from.Add(20 * min)},
				{Status: "down", Start: from.Add(20 * min), End: from.Add(30 * min)},
			},
		},
		{
			name:    "first up sample backfills leading gap",
			samples: []upSample{sample(10*min, true)},
			wantUp:  60 * min,
			want:    nil,
		},
		{
			name:     "first down sample does not backfill",
			samples:  []upSample{sample(40*min, false)},
			wantDown: 20 * min,
			want: []AvailabilitySegment{
				{Status: "unknown", Start: from, End: from.Add(40 * min)},
				{Status: "down", Start: from.Add(40 * min), End: to},
			},
		},
		{
			name:     "sample before range sets initial state, clipped at from",
			samples:  []upSample{sample(-5*min, true), sample(15*min, false)},
			wantUp:   15 * min,
			wantDown: 20 * min,
			want: []AvailabilitySegment{
				{Status: "down", Start: from.Add(15 * min), End: from.Add(35 * min)},
				{Status: "unknown", Start: from.Add(35 * min), End: to},
			},
		},
		{
			name:    "gap within 2x interval stays classified",
			samples: []upSample{sample(0, true), sample(20*min, true)},
			wantUp:  60 * min,
			want:    nil,
		},
		{
			name:    "gap over 2x interval goes unknown",
			samples: []upSample{sample(0, true), sample(40*min, true)},
			wantUp:  40 * min,
			want: []AvailabilitySegment{
				{Status: "unknown", Start: from.Add(20 * min), End: from.Add(40 * min)},
			},
		},
		{
			name:    "last up sample extends to range end",
			samples: []upSample{sample(0, true)},
			wantUp:  60 * min,
			want:    nil,
		},
		{
			name:     "last down sample capped at 2x interval",
			samples:  []upSample{sample(0, false)},
			wantDown: 20 * min,
			want: []AvailabilitySegment{
				{Status: "down", Start: from, End: from.Add(20 * min)},
				{Status: "unknown", Start: from.Add(20 * min), End: to},
			},
		},
		{
			name:     "up then down clipped at to",
			samples:  []upSample{sample(45*min, true), sample(50*min, false)},
			wantUp:   50 * min,
			wantDown: 10 * min,
			want: []AvailabilitySegment{
				{Status: "down", Start: from.Add(50 * min), End: to},
			},
		},
		{
			// A sub-5-minute dip is flapping, not downtime: it folds back into up
			// so the list, the grid, and the summary all ignore it.
			name:    "down shorter than 5 minutes is suppressed",
			samples: []upSample{sample(20*min, false), sample(24*min, true)},
			wantUp:  40 * min,
			want: []AvailabilitySegment{
				{Status: "unknown", Start: from, End: from.Add(20 * min)},
			},
		},
		{
			name:     "down of exactly 5 minutes is an outage",
			samples:  []upSample{sample(20*min, false), sample(25*min, true)},
			wantUp:   35 * min,
			wantDown: 5 * min,
			want: []AvailabilitySegment{
				{Status: "unknown", Start: from, End: from.Add(20 * min)},
				{Status: "down", Start: from.Add(20 * min), End: from.Add(25 * min)},
			},
		},
		{
			name:    "no samples is fully unknown",
			samples: nil,
			want: []AvailabilitySegment{
				{Status: "unknown", Start: from, End: to},
			},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			samples := normalizeSamples(tc.samples)
			up, down := segmentStatus(samples, from, to, interval)
			if up != tc.wantUp || down != tc.wantDown {
				t.Fatalf("got up=%v down=%v; want up=%v down=%v", up, down, tc.wantUp, tc.wantDown)
			}
			got := availabilitySegments(walkStatus(samples, from, to, interval), to, time.UTC)
			if len(got) != len(tc.want) {
				t.Fatalf("got %d segments %+v; want %d", len(got), got, len(tc.want))
			}
			for i := range got {
				if got[i].Status != tc.want[i].Status ||
					!got[i].Start.Equal(tc.want[i].Start) ||
					!got[i].End.Equal(tc.want[i].End) {
					t.Fatalf("segment %d = %+v; want %+v", i, got[i], tc.want[i])
				}
				if got[i].DurationSeconds != int64(got[i].End.Sub(got[i].Start)/time.Second) {
					t.Fatalf("segment %d duration %d does not match span length", i, got[i].DurationSeconds)
				}
				if wantOngoing := got[i].End.Equal(to); got[i].Ongoing != wantOngoing {
					t.Fatalf("segment %d ongoing = %v, want %v", i, got[i].Ongoing, wantOngoing)
				}
			}
		})
	}
}

// Segments must add up to the summary durations so the list and bar agree.
func TestAvailabilitySegmentsMatchSummary(t *testing.T) {
	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(2 * time.Hour)
	interval := 10 * time.Minute
	samples := normalizeSamples([]upSample{
		{ts: from.Add(5 * time.Minute), up: true},
		{ts: from.Add(25 * time.Minute), up: false},
		{ts: from.Add(30 * time.Minute), up: true},
		{ts: from.Add(90 * time.Minute), up: false},
	})
	up, down := segmentStatus(samples, from, to, interval)
	var segDown, segUnknown time.Duration
	for _, seg := range availabilitySegments(walkStatus(samples, from, to, interval), to, time.UTC) {
		d := seg.End.Sub(seg.Start)
		if seg.Status == "down" {
			segDown += d
		} else {
			segUnknown += d
		}
	}
	if segDown != down {
		t.Fatalf("segment down=%v, summary down=%v", segDown, down)
	}
	if segUnknown != to.Sub(from)-up-down {
		t.Fatalf("segment unknown=%v, expected %v", segUnknown, to.Sub(from)-up-down)
	}
}

func TestDowntimePercent(t *testing.T) {
	if p := downtimePercent(0, 0); p != nil {
		t.Fatalf("observed=0 must be null, got %v", *p)
	}
	p := downtimePercent(90, 10)
	if p == nil || *p != 10 {
		t.Fatalf("downtime pct = %v, want 10", p)
	}
	if got := percent(1, 3); got != 33.33 {
		t.Fatalf("percent rounding = %v, want 33.33", got)
	}
}

func TestDedupeInterfaceSeries(t *testing.T) {
	t0 := time.Unix(100, 0)
	t1 := time.Unix(200, 0)
	ms := []Metric{
		{Metric: "ifInOctets", Value: 1, Labels: map[string]any{"ifIndex": "7"}, TS: t0},
		{Metric: "ifInOctets", Value: 2, Labels: map[string]any{"ifIndex": "7", "name": "sfp1"}, TS: t1},
		{Metric: "ifInOctets", Value: 3, Labels: map[string]any{"ifIndex": "1"}, TS: t0},
		{Metric: "hrDiskUsedPct", Value: 10, Labels: map[string]any{"name": "system disk"}, TS: t0},
		{Metric: "hrMemoryUsedPct", Value: 20, Labels: map[string]any{"name": "main memory"}, TS: t0},
	}
	out := dedupeInterfaceSeries(ms)
	if len(out) != 4 {
		t.Fatalf("got %d series, want 4 (if7 collapsed, other labels distinct)", len(out))
	}
	for _, m := range out {
		if m.Metric == "ifInOctets" && m.Labels["ifIndex"] == "7" {
			if m.Value != 2 || m.Labels["name"] != "sfp1" {
				t.Fatalf("if7 should keep the freshest named row, got value=%v labels=%v", m.Value, m.Labels)
			}
		}
	}
}
