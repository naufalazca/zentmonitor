package models

import (
	"testing"
	"time"
)

// Days must split at local midnight in the requested zone, not UTC: a device
// down at 23:30 Jakarta belongs to that local date, not the next UTC one.
func TestDailyAvailabilityLocalDaySplit(t *testing.T) {
	jakarta, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, jakarta)
	to := time.Date(2026, 12, 3, 0, 0, 0, 0, jakarta)
	// Down 23:00–23:30 local on Dec 1.
	spans := []statusSpan{
		{status: "up", start: from, end: time.Date(2026, 12, 1, 23, 0, 0, 0, jakarta)},
		{status: "down", start: time.Date(2026, 12, 1, 23, 0, 0, 0, jakarta), end: time.Date(2026, 12, 1, 23, 30, 0, 0, jakarta)},
		{status: "up", start: time.Date(2026, 12, 1, 23, 30, 0, 0, jakarta), end: to},
	}
	days := dailyAvailability(spans, from, to, jakarta)
	if len(days) != 2 {
		t.Fatalf("got %d days, want 2: %+v", len(days), days)
	}
	if days[0].Date != "2026-12-01" || days[1].Date != "2026-12-02" {
		t.Fatalf("dates = %s, %s", days[0].Date, days[1].Date)
	}
	if days[0].DownSeconds != 1800 {
		t.Fatalf("day 1 down = %d, want 1800", days[0].DownSeconds)
	}
	if days[1].DownSeconds != 0 || days[1].Status != "up" {
		t.Fatalf("day 2 = %+v, want healthy", days[1])
	}
	if days[0].DownEvents != 1 {
		t.Fatalf("day 1 down events = %d, want 1", days[0].DownEvents)
	}
}

// A day with nothing observed must read unknown, not 100% up: the grid would
// otherwise paint data gaps green.
func TestDailyAvailabilityUnobservedDayIsUnknown(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	days := dailyAvailability([]statusSpan{
		{status: "unknown", start: from, end: to},
	}, from, to, time.UTC)
	if len(days) != 1 || days[0].Status != "unknown" || days[0].UptimePct != nil {
		t.Fatalf("got %+v, want one unknown day", days)
	}
}

// A mostly-gap day must read unknown, not green: a 2h-observed 24h day is 8%
// coverage and its "100%" would hide the missing 22h.
func TestDailyAvailabilityDiluteDayIsUnknown(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	days := dailyAvailability([]statusSpan{
		{status: "unknown", start: from, end: from.Add(22 * time.Hour)},
		{status: "up", start: from.Add(22 * time.Hour), end: to},
	}, from, to, time.UTC)
	if len(days) != 1 {
		t.Fatalf("got %d days, want 1", len(days))
	}
	if days[0].Status != "unknown" {
		t.Fatalf("status = %s, want unknown for 8%% coverage", days[0].Status)
	}
	if days[0].UptimePct != nil {
		t.Fatalf("uptime = %v, want nil on a dilute day", *days[0].UptimePct)
	}
	if days[0].CoveragePct != 8.33 {
		t.Fatalf("coverage = %v, want 8.33", days[0].CoveragePct)
	}
}

// Half-observed day is the boundary: 50% coverage still counts as observed.
func TestDailyAvailabilityHalfCoverageIsObserved(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	days := dailyAvailability([]statusSpan{
		{status: "up", start: from, end: from.Add(12 * time.Hour)},
		{status: "unknown", start: from.Add(12 * time.Hour), end: to},
	}, from, to, time.UTC)
	if days[0].Status != "up" || days[0].UptimePct == nil {
		t.Fatalf("day = %+v, want up at 50%% coverage", days[0])
	}
}

// Partial today: only elapsed time counts, so a freshly started day is not
// scored as half-unknown.
func TestDailyAvailabilityPartialDayIgnoresFuture(t *testing.T) {
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC)
	days := dailyAvailability([]statusSpan{
		{status: "up", start: from, end: to},
	}, from, to, time.UTC)
	if len(days) != 1 {
		t.Fatalf("got %d days, want 1", len(days))
	}
	if days[0].UnknownSeconds != 0 || days[0].Status != "up" {
		t.Fatalf("partial day = %+v, want fully up", days[0])
	}
	if days[0].UptimePct == nil || *days[0].UptimePct != 100 {
		t.Fatalf("uptime = %v, want 100", days[0].UptimePct)
	}
}

// Day grid must be dense: every local date in range appears even with no spans,
// so columns line up across devices.
func TestLocalDaysReportDense(t *testing.T) {
	jakarta, _ := time.LoadLocation("Asia/Jakarta")
	from := time.Date(2026, 12, 1, 10, 0, 0, 0, jakarta)
	to := time.Date(2026, 12, 4, 1, 0, 0, 0, jakarta)
	got := localDaysReport(from, to, jakarta)
	want := []string{"2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("day %d = %s, want %s", i, got[i], want[i])
		}
	}
}

// currentStatus must report the trailing run, not just the last span, so the
// "since" label anchors at the real transition.
func TestCurrentStatusTrailingRun(t *testing.T) {
	from := time.Unix(0, 0).UTC()
	spans := []statusSpan{
		{status: "up", start: from, end: from.Add(time.Hour)},
		{status: "down", start: from.Add(time.Hour), end: from.Add(2 * time.Hour)},
	}
	status, since, secs := currentStatus(spans)
	if status != "down" || since == nil || !since.Equal(from.Add(time.Hour)) || secs != 3600 {
		t.Fatalf("got %s since %v (%ds)", status, since, secs)
	}
	if s, _, _ := currentStatus(nil); s != "unknown" {
		t.Fatalf("empty spans = %s, want unknown", s)
	}
}
