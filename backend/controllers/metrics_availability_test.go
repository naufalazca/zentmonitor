package controllers

import (
	"strings"
	"testing"
	"time"
)

// The availability endpoint accepts browser-local ISO timestamps, normalizes
// them to UTC, and rejects bad or out-of-bounds ranges. parseAvailabilityRange
// is the trust boundary, so it is tested directly without a database.
func TestParseAvailabilityRange(t *testing.T) {
	tests := []struct {
		name     string
		from, to string
		wantErr  string
		wantFrom time.Time
		wantTo   time.Time
	}{
		{
			name:     "offset timestamps normalize to UTC",
			from:     "2026-11-30T00:00:00+07:00",
			to:       "2026-12-01T00:00:00+07:00",
			wantFrom: time.Date(2026, 11, 29, 17, 0, 0, 0, time.UTC),
			wantTo:   time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC),
		},
		{
			name:     "zulu timestamps accepted",
			from:     "2026-11-30T00:00:00Z",
			to:       "2026-11-30T06:00:00Z",
			wantFrom: time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC),
			wantTo:   time.Date(2026, 11, 30, 6, 0, 0, 0, time.UTC),
		},
		{
			name:     "dst boundary keeps real local day length",
			from:     "2026-03-08T00:00:00-05:00",
			to:       "2026-03-09T00:00:00-04:00",
			wantFrom: time.Date(2026, 3, 8, 5, 0, 0, 0, time.UTC),
			wantTo:   time.Date(2026, 3, 9, 4, 0, 0, 0, time.UTC),
		},
		{name: "missing from", to: "2026-11-30T06:00:00Z", wantErr: "invalid from"},
		{name: "missing to", from: "2026-11-30T00:00:00Z", wantErr: "invalid to"},
		{name: "malformed from", from: "30-11-2026", to: "2026-11-30T06:00:00Z", wantErr: "invalid from"},
		{name: "from equals to", from: "2026-11-30T00:00:00Z", to: "2026-11-30T00:00:00Z", wantErr: "after"},
		{name: "to before from", from: "2026-11-30T06:00:00Z", to: "2026-11-30T00:00:00Z", wantErr: "after"},
		{name: "range over 32 days", from: "2026-01-01T00:00:00Z", to: "2026-02-03T00:00:00Z", wantErr: "32 days"},
		{
			name:     "full 31-day month accepted",
			from:     "2026-01-01T00:00:00Z",
			to:       "2026-02-01T00:00:00Z",
			wantFrom: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC),
			wantTo:   time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC),
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			from, to, err := parseAvailabilityRange(tc.from, tc.to)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err = %v, want containing %q", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !from.Equal(tc.wantFrom) || !to.Equal(tc.wantTo) {
				t.Fatalf("got [%v,%v], want [%v,%v]", from, to, tc.wantFrom, tc.wantTo)
			}
			if from.Location() != time.UTC || to.Location() != time.UTC {
				t.Fatalf("range must be UTC, got %v/%v", from.Location(), to.Location())
			}
		})
	}
}

// A range that reaches into the future is measured only up to now; future time
// is not-yet-observed, not unknown, so it must not count against coverage.
func TestClampToNow(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	past := time.Date(2026, 12, 2, 6, 0, 0, 0, time.UTC)
	future := now.Add(12 * time.Hour)

	if got := clampToNow(future, now); !got.Equal(now) {
		t.Fatalf("future to = %v, want clamped to now %v", got, now)
	}
	if got := clampToNow(past, now); !got.Equal(past) {
		t.Fatalf("past to = %v, want unchanged %v", got, past)
	}
}
