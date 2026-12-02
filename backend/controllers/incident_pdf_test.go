package controllers

import (
	"strings"
	"testing"
	"time"

	"zentmonitor/models"
)

// pdfFilename and formatDuration are the fragile, pure parts of the RFO report
// layout, so they are tested without a database or a rendered PDF.
func TestPdfFilename(t *testing.T) {
	start := time.Date(2026, 12, 3, 5, 4, 5, 0, time.UTC)
	got := pdfFilename("OLT Cempaka / Baru 01", start)
	want := "rfo-OLT-Cempaka---Baru-01-20261203.pdf"
	if got != want {
		t.Fatalf("pdfFilename = %q, want %q", got, want)
	}
	if empty := pdfFilename("", start); !strings.HasPrefix(empty, "rfo-device-") {
		t.Fatalf("empty target should fall back to device, got %q", empty)
	}
}

func TestFormatDuration(t *testing.T) {
	cases := []struct {
		in   time.Duration
		want string
	}{
		{0, "0 dtk"},
		{45 * time.Second, "45 dtk"},
		{90 * time.Second, "1 mnt 30 dtk"},
		{2*time.Hour + 3*time.Minute + 4*time.Second, "2 jam 3 mnt"},
	}
	for _, tc := range cases {
		if got := formatDuration(tc.in); got != tc.want {
			t.Fatalf("formatDuration(%v) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestFormatPct(t *testing.T) {
	if got := formatPct(12.345); got != "12.35%" {
		t.Fatalf("formatPct = %q", got)
	}
}

// buildIncidentPDF must render a valid PDF from plain data, with no logo file
// present and no database. This is a smoke test for the layout path.
func TestBuildIncidentPDF(t *testing.T) {
	id := "d21200f6-f326-45e4-a14c-bed32fc0c9fb"
	start := time.Date(2026, 12, 3, 1, 56, 0, 0, time.UTC)
	pct := 1.23
	b, err := buildIncidentPDF(pdfReport{
		Company:  "PT. Mampang Daya Saba",
		LogoPath: "does-not-exist.png",
		Incident: models.Incident{ID: id, TargetID: "t1", StartedAt: start, RFO: "Gangguan kabel feeder."},
		Target:   models.Target{ID: "t1", Name: "OLT Cempaka", Kind: "snmp"},
		Ongoing:  true,
		Now:      start.Add(2 * time.Minute),
		End:      start.Add(2 * time.Minute),
		Summary: models.TargetAvailability{
			AvailabilitySummary: models.AvailabilitySummary{DownSeconds: 30, DowntimePct: &pct},
		},
	})
	if err != nil {
		t.Fatalf("buildIncidentPDF: %v", err)
	}
	if len(b) < 800 {
		t.Fatalf("pdf too small: %d bytes", len(b))
	}
	if !strings.HasPrefix(string(b[:5]), "%PDF-") {
		t.Fatalf("not a PDF: %q", b[:5])
	}
}
