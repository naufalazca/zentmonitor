package pdf

import (
	"fmt"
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

// Report ink-on-white palette, shared by every report so letterhead, body and
// rules cannot drift between the RFO and traffic documents.
const (
	inkR, inkG, inkB       = 24, 24, 27
	bodyR, bodyG, bodyB    = 82, 82, 91
	greyR, greyG, greyB    = 113, 113, 122
	faintR, faintG, faintB = 228, 228, 231
	tintR, tintG, tintB    = 247, 247, 248
)

// reportChip is the status pill printed on the title baseline by pdfMasthead.
type reportChip struct {
	Label         string
	R, G, B       int
	BgR, BgG, BgB int
}

// pdfReportFooter installs the shared footer: hairline rule, auto-generated
// note on the left and "Halaman N dari M" on the right. Callers must have
// called AliasNbPages("") before AddPage.
func pdfReportFooter(pdf *gofpdf.Fpdf) {
	pdf.SetFooterFunc(func() {
		pdf.SetY(-16)
		pdf.SetDrawColor(faintR, faintG, faintB)
		pdf.SetLineWidth(0.2)
		pdf.Line(reportLeft, pdf.GetY(), reportRight, pdf.GetY())
		pdf.SetY(-13)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.SetX(reportLeft)
		pdf.CellFormat(reportWidth/2, 4, safeText(pdf, "Digenerate otomatis oleh ZentMonitor"), "", 0, "L", false, 0, "")
		pdf.CellFormat(reportWidth/2, 4, safeText(pdf, fmt.Sprintf("Halaman %d dari {nb}", pdf.PageNo())), "", 0, "R", false, 0, "")
	})
}

// pdfMasthead draws the shared document head: kicker line, device title with
// an optional status chip on the same baseline, host identifier, and the single
// strong rule that closes the masthead. Returns the y of that rule.
func pdfMasthead(pdf *gofpdf.Fpdf, y float64, kicker, title, host string, chip reportChip) float64 {
	const (
		left  = reportLeft
		right = reportRight
		width = reportWidth
	)
	pdf.SetXY(left, y)
	pdf.SetFont("Helvetica", "", 8.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 4, safeText(pdf, kicker), "", 2, "L", false, 0, "")

	y += 8
	pdf.SetXY(left, y)
	pdf.SetFont("Helvetica", "B", 21)
	pdf.SetTextColor(inkR, inkG, inkB)
	titleW := width
	if chip.Label != "" {
		titleW = width - 42
	}
	pdf.CellFormat(titleW, 10, safeText(pdf, title), "", 0, "L", false, 0, "")
	if chip.Label != "" {
		pdf.SetFont("Helvetica", "B", 8.5)
		cw := pdf.GetStringWidth(safeText(pdf, chip.Label)) + 9
		cx := right - cw
		cy := y + 2.4
		pdf.SetFillColor(chip.BgR, chip.BgG, chip.BgB)
		pdf.RoundedRect(cx, cy, cw, 6.5, 3.25, "1234", "F")
		pdf.SetXY(cx, cy)
		pdf.SetTextColor(chip.R, chip.G, chip.B)
		pdf.CellFormat(cw, 6.5, safeText(pdf, chip.Label), "", 0, "C", false, 0, "")
	}

	y += 11
	pdf.SetXY(left, y)
	pdf.SetFont("Helvetica", "", 10)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 5, safeText(pdf, host), "", 2, "L", false, 0, "")

	y += 8
	pdf.SetDrawColor(inkR, inkG, inkB)
	pdf.SetLineWidth(0.6)
	pdf.Line(left, y, right, y)
	pdf.SetLineWidth(0.2)
	return y
}

// pdfDetailField draws a label-over-value pair and returns the y below it.
func pdfDetailField(pdf *gofpdf.Fpdf, x, y, w float64, label, value string) float64 {
	pdf.SetXY(x, y)
	pdf.SetFont("Helvetica", "", 7.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(w, 3.8, safeText(pdf, label), "", 2, "L", false, 0, "")
	pdf.SetXY(x, y+4.4)
	pdf.SetFont("Helvetica", "", 10.5)
	pdf.SetTextColor(inkR, inkG, inkB)
	pdf.MultiCell(w, 5.2, safeText(pdf, value), "", "L", false)
	return pdf.GetY()
}

// pdfDetailRow draws one hairline row of the detail grid: one or two
// label-over-value fields on top of the rule. Pass an empty l2 for a
// single-field row. Returns the y below the row.
func pdfDetailRow(pdf *gofpdf.Fpdf, y float64, l1, v1, l2, v2 string) float64 {
	const (
		left  = reportLeft
		right = reportRight
		width = reportWidth
	)
	colW := (width - 14) / 2
	rightX := left + colW + 14
	pdf.SetDrawColor(faintR, faintG, faintB)
	pdf.SetLineWidth(0.2)
	pdf.Line(left, y, right, y)
	y1 := pdfDetailField(pdf, left, y+2.5, colW, l1, v1)
	if l2 != "" {
		y2 := pdfDetailField(pdf, rightX, y+2.5, colW, l2, v2)
		if y2 > y1 {
			y1 = y2
		}
	}
	return y1 + 3
}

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
