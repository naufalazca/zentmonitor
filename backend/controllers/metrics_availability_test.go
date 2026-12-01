package controllers

import (
	"testing"
	"time"
)

// dayRange turns an optional YYYY-MM-DD into a UTC [start, next-day) window.
// A date is a calendar day, not an instant, so it must not go through
// parseTime (RFC3339). Empty means "today" in UTC.
func TestDayRange(t *testing.T) {
	now := time.Date(2026, 11, 30, 13, 45, 0, 0, time.UTC)

	from, to, err := dayRange("", now)
	if err != nil {
		t.Fatal(err)
	}
	if want := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC); !from.Equal(want) {
		t.Fatalf("default from = %v, want %v", from, want)
	}
	if want := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC); !to.Equal(want) {
		t.Fatalf("default to = %v, want %v", to, want)
	}

	from, to, err = dayRange("2026-11-29", now)
	if err != nil {
		t.Fatal(err)
	}
	if want := time.Date(2026, 11, 29, 0, 0, 0, 0, time.UTC); !from.Equal(want) {
		t.Fatalf("explicit from = %v, want %v", from, want)
	}
	if want := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC); !to.Equal(want) {
		t.Fatalf("explicit to = %v, want %v", to, want)
	}

	if _, _, err := dayRange("30-11-2026", now); err == nil {
		t.Fatal("malformed date must be rejected")
	}
	if _, _, err := dayRange("2026-13-01", now); err == nil {
		t.Fatal("out-of-range month must be rejected")
	}
}
