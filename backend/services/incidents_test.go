package services

import (
	"testing"
	"time"

	"zentmonitor/models"
)

// normalizeIncident is the trust boundary for incoming incident writes: it
// trims and requires the RFO, requires a start, and rejects an end before the
// start while tolerating an ongoing (nil end) incident.
func TestNormalizeIncident(t *testing.T) {
	start := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	end := start.Add(time.Hour)
	before := start.Add(-time.Minute)

	t.Run("trims and accepts ongoing", func(t *testing.T) {
		got, err := normalizeIncident(models.IncidentInput{
			TargetID:  "  t1 ",
			RFO:       "  kabel putus  ",
			StartedAt: start,
		}, true)
		if err != nil {
			t.Fatal(err)
		}
		if got.RFO != "kabel putus" || got.TargetID != "t1" || got.EndedAt != nil {
			t.Fatalf("unexpected normalized input: %+v", got)
		}
		if got.StartedAt.Location() != time.UTC {
			t.Fatalf("started_at not UTC: %v", got.StartedAt.Location())
		}
	})

	t.Run("update does not require target", func(t *testing.T) {
		got, err := normalizeIncident(models.IncidentInput{
			RFO: "rfo", StartedAt: start,
		}, false)
		if err != nil {
			t.Fatalf("update without target must be allowed: %v", err)
		}
		if got.RFO != "rfo" {
			t.Fatalf("rfo = %q, want rfo", got.RFO)
		}
	})

	t.Run("accepts a valid end", func(t *testing.T) {
		got, err := normalizeIncident(models.IncidentInput{
			TargetID: "t1", RFO: "rfo", StartedAt: start, EndedAt: &end,
		}, true)
		if err != nil {
			t.Fatal(err)
		}
		if got.EndedAt == nil || !got.EndedAt.Equal(end) {
			t.Fatalf("ended_at = %v, want %v", got.EndedAt, end)
		}
	})

	for _, tc := range []struct {
		name string
		in   models.IncidentInput
	}{
		{"missing target", models.IncidentInput{RFO: "x", StartedAt: start}},
		{"empty rfo", models.IncidentInput{TargetID: "t1", RFO: "   ", StartedAt: start}},
		{"missing start", models.IncidentInput{TargetID: "t1", RFO: "x"}},
		{"end before start", models.IncidentInput{TargetID: "t1", RFO: "x", StartedAt: start, EndedAt: &before}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := normalizeIncident(tc.in, true); err == nil {
				t.Fatal("expected validation error")
			}
		})
	}
}
