package pdf

import (
	"os"
	"time"

	"github.com/jung-kurt/gofpdf"

	"zentmonitor/services"
)

// Report page geometry, shared by the layout and the chart drawing.
const (
	reportLeft  = 16.0
	reportRight = 194.0
	reportWidth = 178.0
)

// pdfBrandHeader draws the publisher logo, company name and a subtitle line at
// the top of a report page, and returns the y where the brand block ends. Shared
// by every report so the letterhead cannot drift between documents. The logo is
// optional: a missing file simply leaves the text flush with the margin.
func pdfBrandHeader(pdf *gofpdf.Fpdf, company, subtitle, logoPath string) float64 {
	const left = 16.0
	const right = 194.0
	const logoH = 14.0
	y := 16.0
	textX := left
	if st, err := os.Stat(logoPath); err == nil && !st.IsDir() {
		if info := pdf.RegisterImage(logoPath, ""); info != nil && info.Height() > 0 {
			h := logoH
			w := h * info.Width() / info.Height()
			if w > 42 {
				w = 42
				h = w * info.Height() / info.Width()
			}
			pdf.Image(logoPath, left, y, w, h, false, "", 0, "")
			textX = left + w + 5
		}
	}
	pdf.SetXY(textX, y)
	pdf.SetFont("Helvetica", "B", 16)
	pdf.SetTextColor(30, 41, 59)
	pdf.CellFormat(right-textX, 7, safeText(pdf, company), "", 2, "L", false, 0, "")
	pdf.SetX(textX)
	pdf.SetFont("Helvetica", "", 8.5)
	pdf.SetTextColor(100, 116, 139)
	pdf.CellFormat(right-textX, 5, safeText(pdf, subtitle), "", 2, "L", false, 0, "")

	bottom := y + logoH
	if b := pdf.GetY(); b > bottom {
		bottom = b
	}
	return bottom
}

// slugName forwards to the shared slug helper so report filenames and photo
// bucket keys cannot drift apart.
func slugName(target string) string {
	return services.SlugName(target)
}

// DisplayLocation resolves the zone the report should print in. An unknown or
// missing zone falls back to the server's local zone, which keeps older links
// working; the container has no tzdata, so that normally means UTC.
func DisplayLocation(tz string) *time.Location {
	if tz != "" {
		if loc, err := time.LoadLocation(tz); err == nil {
			return loc
		}
	}
	return time.Local
}

// safeText translates UTF-8 to the core font's Windows-1252 encoding. gofpdf's
// built-in fonts expect already-encoded bytes, so every string passed to a cell
// must go through here once; unsupported runes degrade to '?' instead of
// corrupting the run.
func safeText(pdf *gofpdf.Fpdf, s string) string {
	return pdf.UnicodeTranslatorFromDescriptor("")(s)
}
