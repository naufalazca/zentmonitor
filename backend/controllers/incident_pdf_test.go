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
	jakarta, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}
	// 18:30 UTC is already the next day in Jakarta, so the filename must follow
	// the zone the report prints in, not UTC.
	start := time.Date(2026, 12, 3, 18, 30, 0, 0, time.UTC)
	got := pdfFilename("OLT Cempaka / Baru 01", start, jakarta)
	want := "rfo-OLT-Cempaka---Baru-01-20261204.pdf"
	if got != want {
		t.Fatalf("pdfFilename = %q, want %q", got, want)
	}
	if empty := pdfFilename("", start, jakarta); !strings.HasPrefix(empty, "rfo-device-") {
		t.Fatalf("empty target should fall back to device, got %q", empty)
	}
}

// formatIDTime must print the timestamp in the zone it is given, since the
// container's own local zone is UTC.
func TestFormatIDTimeZone(t *testing.T) {
	jakarta, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}
	start := time.Date(2026, 12, 3, 18, 56, 0, 0, time.UTC)
	got := formatIDTime(start.In(jakarta))
	want := "4 Desember 2026, 01:56 GMT+7"
	if got != want {
		t.Fatalf("formatIDTime = %q, want %q", got, want)
	}
}

func TestDisplayLocation(t *testing.T) {
	if loc := displayLocation("Asia/Jakarta"); loc.String() != "Asia/Jakarta" {
		t.Fatalf("displayLocation = %v, want Asia/Jakarta", loc)
	}
	if loc := displayLocation("Not/AZone"); loc != time.Local {
		t.Fatalf("unknown zone should fall back to local, got %v", loc)
	}
	if loc := displayLocation(""); loc != time.Local {
		t.Fatalf("empty zone should fall back to local, got %v", loc)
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
		Loc:      time.UTC,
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
