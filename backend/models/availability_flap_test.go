package models

import (
	"testing"
	"time"
)

// A sustained outage sampled at the poll cadence must read as down. Each
// sample yields a ~60s span, so the flap threshold (5m) must be judged
// against the coalesced run, not against one sample's span — otherwise a
// 4-hour outage is 240 sub-threshold spans all reclassified as up.
func TestSuppressFlapsJudgesCoalescedRun(t *testing.T) {
	from := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	to := from.Add(4 * time.Hour)
	var samples []upSample
	for ts := from; ts.Before(to); ts = ts.Add(60 * time.Second) {
		samples = append(samples, upSample{ts: ts, up: false})
	}

	up, down := segmentStatus(samples, from, to, time.Minute)
	if down < to.Sub(from)-2*time.Minute {
		t.Fatalf("down = %v of a %v outage; sustained down was reclassified as up", down, to.Sub(from))
	}
	if up > 2*time.Minute {
		t.Fatalf("up = %v, want ~0 for a fully down window", up)
	}
}

// A blip shorter than the threshold is still swallowed and must not split
// the surrounding up run.
func TestSuppressFlapsSwallowsShortBlip(t *testing.T) {
	from := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	to := from.Add(20 * time.Minute)
	var samples []upSample
	for ts := from; ts.Before(to); ts = ts.Add(60 * time.Second) {
		down := !ts.Before(from.Add(10*time.Minute)) && ts.Before(from.Add(13*time.Minute))
		samples = append(samples, upSample{ts: ts, up: !down})
	}

	up, down := segmentStatus(samples, from, to, time.Minute)
	if down != 0 {
		t.Fatalf("down = %v, want 0 after flap suppression", down)
	}
	if up < to.Sub(from)-2*time.Minute {
		t.Fatalf("up = %v, want the whole window", up)
	}
	if n := len(availabilitySegments(walkStatus(samples, from, to, time.Minute), to, time.UTC)); n != 0 {
		t.Fatalf("segments = %d, want 0 for an always-up device", n)
	}
}
