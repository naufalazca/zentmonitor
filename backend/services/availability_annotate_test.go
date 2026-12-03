package services

import (
	"testing"
	"time"

	"zentmonitor/models"
)

// annotateSegments is the backend-side join the availability UI depends on:
// a down span gets the most recently updated overlapping RFO, unknown spans
// never do, and an outage without a note stays empty instead of borrowing a
// neighbouring incident's cause.
func TestAnnotateSegments(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	seg := func(status string, start, end time.Time) models.AvailabilitySegment {
		return models.AvailabilitySegment{Status: status, Start: start, End: end, DurationSeconds: int64(end.Sub(start) / time.Second)}
	}
	devices := []models.TargetAvailability{{
		TargetID: "t1",
		Segments: []models.AvailabilitySegment{
			seg("down", t0, t0.Add(time.Hour)),
			seg("unknown", t0.Add(time.Hour), t0.Add(2*time.Hour)),
			seg("down", t0.Add(2*time.Hour), t0.Add(3*time.Hour)),
		},
	}}

	older := models.Incident{
		ID: "old", TargetID: "t1", RFO: "older",
		StartedAt: t0, EndedAt: ptrTime(t0.Add(30 * time.Minute)),
		UpdatedAt: t0,
	}
	newer := models.Incident{
		ID: "new", TargetID: "t1", RFO: "newer",
		StartedAt: t0.Add(10 * time.Minute), EndedAt: ptrTime(t0.Add(50 * time.Minute)),
		UpdatedAt: t0.Add(time.Minute),
	}
	other := models.Incident{
		ID: "other", TargetID: "t2", RFO: "other device",
		StartedAt: t0, EndedAt: ptrTime(t0.Add(time.Hour)),
		UpdatedAt: t0.Add(2 * time.Minute),
	}
	ongoing := models.Incident{
		ID: "open", TargetID: "t1", RFO: "still down",
		StartedAt: t0.Add(150 * time.Minute), UpdatedAt: t0,
	}

	annotateSegments(devices, []models.Incident{older, newer, other, ongoing})

	got := devices[0].Segments
	if got[0].RFO != "newer" || got[0].IncidentID == nil || *got[0].IncidentID != "new" {
		t.Fatalf("segment 0 = %+v, want newest overlapping RFO", got[0])
	}
	if got[1].RFO != "" || got[1].IncidentID != nil {
		t.Fatalf("unknown span must not carry an RFO: %+v", got[1])
	}
	if got[2].RFO != "still down" || got[2].IncidentID == nil || *got[2].IncidentID != "open" {
		t.Fatalf("ongoing incident must match: %+v", got[2])
	}
}

func TestIncidentOverlaps(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	span := models.AvailabilitySegment{Start: t0, End: t0.Add(time.Hour)}

	cases := []struct {
		name string
		inc  models.Incident
		want bool
	}{
		{"inside", models.Incident{StartedAt: t0.Add(10 * time.Minute), EndedAt: ptrTime(t0.Add(20 * time.Minute))}, true},
		{"covers span", models.Incident{StartedAt: t0.Add(-time.Hour), EndedAt: ptrTime(t0.Add(2 * time.Hour))}, true},
		{"ongoing", models.Incident{StartedAt: t0.Add(30 * time.Minute)}, true},
		{"ends exactly at span start", models.Incident{StartedAt: t0.Add(-time.Hour), EndedAt: ptrTime(t0)}, false},
		{"starts exactly at span end", models.Incident{StartedAt: t0.Add(time.Hour), EndedAt: ptrTime(t0.Add(2 * time.Hour))}, false},
		{"before", models.Incident{StartedAt: t0.Add(-2 * time.Hour), EndedAt: ptrTime(t0.Add(-time.Hour))}, false},
	}
	for _, tc := range cases {
		if got := incidentOverlaps(tc.inc, span); got != tc.want {
			t.Fatalf("%s: overlap = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func ptrTime(t time.Time) *time.Time { return &t }
