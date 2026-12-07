package controllers

import (
	"os"

	"github.com/jung-kurt/gofpdf"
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

// slugName reduces a device name to a filename-safe slug, falling back to
// "device" when nothing survives.
func slugName(target string) string {
	keep := make([]rune, 0, len(target))
	for _, r := range target {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
			keep = append(keep, r)
		// A dot is kept so a host/IP survives as "10.66.3.1"; filenames may
		// contain it anywhere after the first character.
		case r == '-' || r == '_' || r == '.':
			keep = append(keep, r)
		default:
			keep = append(keep, '-')
		}
	}
	slug := string(keep)
	if slug == "" {
		return "device"
	}
	return slug
}
