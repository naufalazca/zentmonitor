package models

import (
	"testing"
	"time"
)

// A device added mid-range must not be credited with up time before it
// existed. TAMBAN: created 2026-12-04T04:06:27Z, first icmp.up sample
// 04:12:59Z, report from 2026-11-30T17:00Z. Backfilling the leading gap as up
// would invent 3d13h of uptime and start CurrentSince at the range edge.
func TestTargetAvailabilityClampsToCreatedAt(t *testing.T) {
	created := time.Date(2026, 12, 4, 4, 6, 27, 0, time.UTC)
	from := time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 4, 5, 0, 0, 0, time.UTC)
	tgt := Target{ID: "t1", Name: "TAMBAN", Kind: KindICMP, CreatedAt: created}
	samples := []upSample{
		{ts: time.Date(2026, 12, 4, 4, 12, 59, 0, time.UTC), up: true},
		{ts: time.Date(2026, 12, 4, 4, 18, 0, 0, time.UTC), up: true},
	}

	got := targetAvailability(tgt, samples, from, to, int64(to.Sub(from)/time.Second))

	// Nothing before created_at may be counted as observed.
	if got.UpSeconds+got.DownSeconds > int64(to.Sub(created)/time.Second)+1 {
		t.Fatalf("observed %d s > time since created %d s", got.UpSeconds+got.DownSeconds, int64(to.Sub(created)/time.Second))
	}
	if got.CurrentSince == nil || got.CurrentSince.Before(created) {
		t.Fatalf("current_since = %v, must be >= created_at %v", got.CurrentSince, created)
	}
	// Coverage is measured against the clamped window, so a healthy device
	// added near the end of the range is not reported as 3% covered.
	if got.CoveragePct < 80 {
		t.Fatalf("coverage = %.2f%%, want the clamped window covered", got.CoveragePct)
	}
	// The day grid must start at the device's first local day, not the range's.
	if len(got.Days) != 1 || got.Days[0].Date != "2026-12-04" {
		t.Fatalf("days = %+v, want a single 2026-12-04 cell", got.Days)
	}
	if len(got.Segments) != 0 {
		t.Fatalf("segments = %+v, want none for an always-up device", got.Segments)
	}
}

// A device whose created_at predates the range keeps the full window: the
// clamp must not shorten reporting for devices that already existed.
func TestTargetAvailabilityKeepsFullRangeForOldDevice(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	tgt := Target{ID: "t2", Name: "OLD", Kind: KindICMP, CreatedAt: from.AddDate(0, 0, -10)}
	var samples []upSample
	for ts := from; ts.Before(to); ts = ts.Add(PollIntervalSeconds * time.Second) {
		samples = append(samples, upSample{ts: ts, up: true})
	}
	got := targetAvailability(tgt, samples, from, to, int64(to.Sub(from)/time.Second))

	if got.CoveragePct != 100 {
		t.Fatalf("coverage = %.2f%%, want 100 for a pre-existing device", got.CoveragePct)
	}
	if len(got.Days) != 1 || got.Days[0].Date != "2026-12-01" {
		t.Fatalf("days = %+v, want the range's own day", got.Days)
	}
	if got.CurrentSince == nil || got.CurrentSince.Before(from) {
		t.Fatalf("current_since = %v, must stay inside the range", got.CurrentSince)
	}
}
