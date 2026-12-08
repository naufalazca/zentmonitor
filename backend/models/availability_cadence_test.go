package models

import (
	"testing"
	"time"
)

// Migration 00020 rewrote every target to a 60s cadence, but the samples it
// rewrote the row for keep their old spacing: a 300s range is then read with a
// 120s gap threshold, every legacy sample is capped at 120s, and each day that
// was fully observed collapses to "unknown" (ALALAK/ANJIR measured 40%
// coverage on 01-07 Dec 2026). Cadence must come from the data, not the row.
func TestTargetAvailabilityUsesObservedCadence(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.AddDate(0, 0, 1)
	tgt := Target{ID: "t1", Name: "ALALAK", Kind: KindSNMP, IntervalSeconds: 60, CreatedAt: from.AddDate(0, 0, -1)}
	var samples []upSample
	for ts := from; ts.Before(to); ts = ts.Add(300 * time.Second) {
		samples = append(samples, upSample{ts: ts, up: true})
	}

	got := targetAvailability(tgt, samples, from, to, int64(to.Sub(from)/time.Second))

	if got.CoveragePct < 99 {
		t.Fatalf("coverage = %.2f%%, want the legacy 300s range fully observed", got.CoveragePct)
	}
	if len(got.Days) != 1 || got.Days[0].Status != "up" {
		t.Fatalf("days = %+v, want one up cell", got.Days)
	}
	if got.UptimePct == nil || *got.UptimePct < 99 {
		t.Fatalf("uptime = %v, want 100", got.UptimePct)
	}
}

// A real data gap must stay unknown. The poller wrote nothing for 6h, so the
// gap is one outlier against a 60s cadence -- never a cadence of its own.
func TestTargetAvailabilityKeepsRealGapUnknown(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.AddDate(0, 0, 1)
	tgt := Target{ID: "t2", Name: "OK", Kind: KindICMP, IntervalSeconds: 60, CreatedAt: from.AddDate(0, 0, -1)}
	var samples []upSample
	for ts := from; ts.Before(to); ts = ts.Add(PollIntervalSeconds * time.Second) {
		if !ts.Before(from.Add(6*time.Hour)) && ts.Before(from.Add(12*time.Hour)) {
			continue
		}
		samples = append(samples, upSample{ts: ts, up: true})
	}

	got := targetAvailability(tgt, samples, from, to, int64(to.Sub(from)/time.Second))

	// 6h of 24h unobserved leaves 75% coverage; more means the gap was filled
	// in as up.
	if got.CoveragePct > 76 {
		t.Fatalf("coverage = %.2f%%, want the 6h gap to stay unobserved", got.CoveragePct)
	}
}

func TestSampleGapUsesRepeatedCadence(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	series := func(step time.Duration, n int) []upSample {
		out := make([]upSample, 0, n)
		for i := 0; i < n; i++ {
			out = append(out, upSample{ts: from.Add(time.Duration(i) * step), up: true})
		}
		return out
	}
	gapOf := func(samples []upSample, i int, interval time.Duration) time.Duration {
		return sampleGap(samples, i, interval, cadenceSet(samples, interval),
			time.Duration(availabilityGapFactor)*interval)
	}

	// Legacy 300s cadence: each sample holds for 2x300s.
	if got := gapOf(series(300*time.Second, 10), 4, time.Minute); got != 10*time.Minute {
		t.Fatalf("gap = %v, want 10m0s", got)
	}
	// A 60s cadence is untouched.
	if got := gapOf(series(time.Minute, 10), 4, time.Minute); got != 2*time.Minute {
		t.Fatalf("gap = %v, want 2m0s", got)
	}
	// Two samples cannot establish a cadence: stay on the configured interval.
	if got := gapOf(series(300*time.Second, 2), 0, time.Minute); got != 2*time.Minute {
		t.Fatalf("gap = %v, want the conservative 2m0s", got)
	}
	// A one-off hole is not a cadence: it must not widen the neighbour's claim.
	hole := append(series(time.Minute, 5), upSample{ts: from.Add(6 * time.Hour), up: true})
	if got := gapOf(hole, 4, time.Minute); got != 2*time.Minute {
		t.Fatalf("gap = %v, want the hole ignored", got)
	}
}
