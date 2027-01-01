package pdf

import (
	"bytes"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/jung-kurt/gofpdf"

	"zentmonitor/models"
)

// TrafficReport is the input to BuildTraffic.
type TrafficReport struct {
	Company  string
	LogoPath string
	Target   models.Target
	From     time.Time
	To       time.Time
	Loc      *time.Location
	Usage    []models.TrafficUsage
	Series   []TrafficChart
}

// TrafficChart is one interface's plotted history: the same download/upload
// lines the sensor dialog draws, kept as timestamped bps samples.
//
// IfIndex keys the chart back to its interface series ("ifIndex" label value).
// DownloadExtremes/UploadExtremes optionally override the card's Peak/P95 with
// values computed from the raw samples of the window: the chart points are
// bucket-last samples, so reducing them under-reads the true peak and makes P95
// a percentile of one sample per bucket instead of of every sample.
type TrafficChart struct {
	Label            string
	IfIndex          string
	Download         []TrafficPoint
	Upload           []TrafficPoint
	DownloadExtremes *TrafficExtremes
	UploadExtremes   *TrafficExtremes
}

// TrafficExtremes is the raw-sample Peak/P95 pair for one direction of an
// interface, as computed by models.TrafficPeakP95BySeries.
type TrafficExtremes struct {
	Peak float64
	P95  float64
}

// TrafficPoint is one timestamped bps sample.
type TrafficPoint struct {
	TS    time.Time
	Value float64
}

// TrafficRateStats summarizes one direction's samples the way a PRTG report
// does: peak, mean, and the 95th percentile.
type TrafficRateStats struct {
	Peak float64
	Avg  float64
	P95  float64
}

// BuildSeries splits the queried points into one chart per interface,
// download and upload kept apart so each line gets its own color. Stored values
// are already bit/s rates (the poller converts octets before insert), so the
// chart plots them as-is.
func BuildSeries(points []models.Metric, interfaces []string) []TrafficChart {
	wanted := make(map[string]bool, len(interfaces))
	for _, id := range interfaces {
		wanted[id] = true
	}
	byIndex := make(map[string]*TrafficChart)
	order := make([]string, 0)
	for _, p := range points {
		id := stringLabel(p.Labels, "ifIndex")
		if id == "" || (len(wanted) > 0 && !wanted[id]) {
			continue
		}
		chart := byIndex[id]
		if chart == nil {
			name := stringLabel(p.Labels, "name")
			if name == "" {
				name = "Interface " + id
			}
			chart = &TrafficChart{Label: name, IfIndex: id}
			byIndex[id] = chart
			order = append(order, id)
		}
		point := TrafficPoint{TS: p.TS, Value: p.Value}
		switch p.Metric {
		case "ifInOctets":
			chart.Download = append(chart.Download, point)
		case "ifOutOctets":
			chart.Upload = append(chart.Upload, point)
		}
	}
	out := make([]TrafficChart, 0, len(order))
	for _, id := range order {
		chart := byIndex[id]
		sort.Slice(chart.Download, func(i, j int) bool {
			return chart.Download[i].TS.Before(chart.Download[j].TS)
		})
		sort.Slice(chart.Upload, func(i, j int) bool {
			return chart.Upload[i].TS.Before(chart.Upload[j].TS)
		})
		out = append(out, *chart)
	}
	return out
}

// BuildTraffic lays out the usage report in the same ink-on-white editorial
// language as the RFO: brand header, device masthead with a strong rule, compact
// metadata strip, hero summary with a DL/UL split bar, a volume-only ranking
// table when multiple interfaces are present, integrated per-interface cards
// (volume, per-direction Peak/Avg/P95, and embedded rate chart), and a
// methodology note.
func BuildTraffic(rep TrafficReport) ([]byte, error) {
	pdf := gofpdf.New("P", "mm", "A4", "")
	pdf.AliasNbPages("")
	pdf.SetMargins(16, 16, 16)
	pdf.SetAutoPageBreak(true, 20)
	pdf.SetTitle("Laporan Trafik - "+rep.Target.Name, true)
	pdf.SetAuthor(rep.Company, true)
	pdf.SetCreator("ZentMonitor", true)

	const (
		left       = reportLeft
		right      = reportRight
		width      = reportWidth
		pageBottom = 275.0
	)
	dlR, dlG, dlB := 21, 128, 61
	ulR, ulG, ulB := 185, 28, 28

	loc := rep.Loc
	if loc == nil {
		loc = time.UTC
	}
	periodShort := formatCompactTime(rep.From.In(loc)) + " - " + formatCompactTime(rep.To.In(loc))

	pdfReportFooter(pdf)

	pdf.AddPage()
	headerBottom := pdfBrandHeader(pdf, rep.Company, "Laporan Penggunaan Trafik", rep.LogoPath)

	host := targetHostString(rep.Target)
	if host == "" {
		host = rep.Target.Name
	}
	chip := reportChip{
		Label: fmt.Sprintf("%d Interface", len(rep.Usage)),
		R:     inkR, G: inkG, B: inkB,
		BgR: faintR, BgG: faintG, BgB: faintB,
	}
	yy := pdfMasthead(pdf, headerBottom+7, "LAPORAN PENGGUNAAN TRAFIK", rep.Target.Name, host, chip)

	// Detail grid mirrors the RFO: label-over-value pairs on hairline rows.
	yy += 4
	sectionHead(pdf, left, right, width, yy, "DETAIL LAPORAN", inkR, inkG, inkB, faintR, faintG, faintB)
	yy = pdf.GetY() + 3.2
	yy = pdfDetailRow(pdf, yy, "Periode", periodShort, "Durasi", formatDurationFormal(rep.To.Sub(rep.From)))
	yy = pdfDetailRow(pdf, yy, "Jumlah Interface", fmt.Sprintf("%d", len(rep.Usage)), "Zona Waktu", gmtLabel(rep.From.In(loc)))
	pdf.SetDrawColor(faintR, faintG, faintB)
	pdf.Line(left, yy, right, yy)
	yy += 4.5

	// Aggregate totals for the hero strip and per-interface share calculation.
	var dl, ul float64
	for _, u := range rep.Usage {
		dl += u.DownloadBytes
		ul += u.UploadBytes
	}
	totalBytes := dl + ul
	dlPct, ulPct := 0.0, 0.0
	dlSub, ulSub, totSub := "", "", ""
	if totalBytes > 0 {
		dlPct = dl / totalBytes * 100
		ulPct = ul / totalBytes * 100
		dlSub = fmt.Sprintf("%.1f%% dari total", dlPct)
		ulSub = fmt.Sprintf("%.1f%% dari total", ulPct)
		if ul > 0 {
			totSub = fmt.Sprintf("Rasio DL / UL  %.1f : 1", dl/ul)
		} else if dl > 0 {
			totSub = "100% Download"
		}
	}

	// Hero summary strip: total volume with proportional DL/UL bar + direction figures.
	sectionHead(pdf, left, right, width, yy, "RINGKASAN TRAFIK", inkR, inkG, inkB, faintR, faintG, faintB)
	heroTop := pdf.GetY() + 4.5
	const (
		totColW = 74.0
		dirColW = 46.0
		gapHero = 6.0
	)
	totX := left
	dlX := left + totColW + gapHero
	ulX := dlX + dirColW + gapHero

	// Vertical hairline dividers separating total from direction columns.
	pdf.SetDrawColor(faintR, faintG, faintB)
	pdf.SetLineWidth(0.2)
	pdf.Line(dlX-gapHero/2, heroTop+0.5, dlX-gapHero/2, heroTop+21)
	pdf.Line(ulX-gapHero/2, heroTop+0.5, ulX-gapHero/2, heroTop+21)

	pdf.SetXY(totX, heroTop)
	pdf.SetFont("Helvetica", "B", 6.8)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(totColW, 3.6, "TOTAL VOLUME", "", 2, "L", false, 0, "")
	pdf.SetXY(totX, heroTop+4)
	pdf.SetFont("Helvetica", "B", 16.5)
	pdf.SetTextColor(inkR, inkG, inkB)
	pdf.CellFormat(totColW, 7.8, safeText(pdf, formatBytesReport(totalBytes)), "", 2, "L", false, 0, "")
	drawSplitBar(pdf, totX, heroTop+13.2, totColW-10, 2.4, dl, ul, dlR, dlG, dlB, ulR, ulG, ulB)
	if totSub != "" {
		pdf.SetXY(totX, heroTop+17.2)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(totColW, 3.8, safeText(pdf, totSub), "", 0, "L", false, 0, "")
	}

	dirStats := []struct {
		x          float64
		label      string
		value, sub string
		r, g, b    int
	}{
		{dlX, "DOWNLOAD", formatBytesReport(dl), dlSub, dlR, dlG, dlB},
		{ulX, "UPLOAD", formatBytesReport(ul), ulSub, ulR, ulG, ulB},
	}
	for _, c := range dirStats {
		pdf.SetXY(c.x, heroTop)
		pdf.SetFont("Helvetica", "B", 6.8)
		pdf.SetTextColor(c.r, c.g, c.b)
		pdf.CellFormat(dirColW, 3.6, safeText(pdf, c.label), "", 2, "L", false, 0, "")
		pdf.SetXY(c.x, heroTop+4)
		pdf.SetFont("Helvetica", "B", 15)
		pdf.SetTextColor(inkR, inkG, inkB)
		pdf.CellFormat(dirColW, 7.8, safeText(pdf, c.value), "", 2, "L", false, 0, "")
		if c.sub != "" {
			pdf.SetXY(c.x, heroTop+13.2)
			pdf.SetFont("Helvetica", "", 7.5)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(dirColW, 3.8, safeText(pdf, c.sub), "", 0, "L", false, 0, "")
		}
	}
	yy = heroTop + 22.5
	pdf.SetDrawColor(faintR, faintG, faintB)
	pdf.SetLineWidth(0.2)
	pdf.Line(left, yy, right, yy)
	yy += 4.5

	sorted := append([]models.TrafficUsage(nil), rep.Usage...)
	sort.SliceStable(sorted, func(i, j int) bool {
		return sorted[i].DownloadBytes+sorted[i].UploadBytes >
			sorted[j].DownloadBytes+sorted[j].UploadBytes
	})

	// Compact volume-only ranking table when there are multiple interfaces.
	// Keeping rates out of this table prevents GB vs Gbps confusion.
	if len(sorted) > 1 {
		sectionHead(pdf, left, right, width, yy, "RINGKASAN PER INTERFACE", inkR, inkG, inkB, faintR, faintG, faintB)
		yy = pdf.GetY() + 2.5

		cols := []float64{72, 24, 22, 24, 36}
		colX := make([]float64, len(cols))
		accX := left
		for i, w := range cols {
			colX[i] = accX
			accX += w
		}

		drawRankHeader := func() {
			pdf.SetFont("Helvetica", "B", 6.8)
			pdf.SetTextColor(bodyR, bodyG, bodyB)
			headers := []string{"INTERFACE", "DOWNLOAD", "UPLOAD", "TOTAL", "PORSI & RASIO"}
			for i, h := range headers {
				align := "R"
				if i == 0 {
					align = "L"
				}
				pdf.SetXY(colX[i], yy)
				pdf.CellFormat(cols[i], 5.4, safeText(pdf, h), "", 0, align, false, 0, "")
			}
			yy += 5.6
			pdf.SetDrawColor(inkR, inkG, inkB)
			pdf.SetLineWidth(0.35)
			pdf.Line(left, yy, right, yy)
			pdf.SetLineWidth(0.2)
		}
		drawRankHeader()

		const tableFontSize = 8.3
		const lineH = 4.0
		for _, u := range sorted {
			name := u.Name
			if name == "" {
				name = "Interface " + u.IfIndex
			}
			pdf.SetFont("Helvetica", "", tableFontSize)
			lines := pdf.SplitLines([]byte(safeText(pdf, name)), cols[0]-3)
			if len(lines) == 0 {
				lines = [][]byte{[]byte(safeText(pdf, name))}
			}
			rowH := math.Max(6.8, float64(len(lines))*lineH+2.6)
			if yy+rowH > pageBottom {
				pdf.AddPage()
				yy = 22
				drawRankHeader()
			}

			textTop := yy + (rowH-float64(len(lines))*lineH)/2
			pdf.SetXY(colX[0], textTop)
			pdf.SetFont("Helvetica", "", tableFontSize)
			pdf.SetTextColor(inkR, inkG, inkB)
			pdf.MultiCell(cols[0]-3, lineH, safeText(pdf, name), "", "L", false)

			ifTotal := u.DownloadBytes + u.UploadBytes
			shareStr := formatSharePct(ifTotal, totalBytes)

			pdf.SetXY(colX[1], yy)
			pdf.SetFont("Helvetica", "", tableFontSize)
			pdf.SetTextColor(dlR, dlG, dlB)
			pdf.CellFormat(cols[1], rowH, formatBytesReport(u.DownloadBytes), "", 0, "R", false, 0, "")
			pdf.SetTextColor(ulR, ulG, ulB)
			pdf.CellFormat(cols[2], rowH, formatBytesReport(u.UploadBytes), "", 0, "R", false, 0, "")
			pdf.SetTextColor(inkR, inkG, inkB)
			pdf.SetFont("Helvetica", "B", tableFontSize)
			pdf.CellFormat(cols[3], rowH, formatBytesReport(ifTotal), "", 0, "R", false, 0, "")

			// Stacked DL/UL micro-bar + share percentage right-aligned.
			const barW = 19.0
			const barH = 2.0
			const pctW = 12.5
			barX := right - pctW - 2.2 - barW
			barY := yy + (rowH-barH)/2
			drawSplitBar(pdf, barX, barY, barW, barH, u.DownloadBytes, u.UploadBytes, dlR, dlG, dlB, ulR, ulG, ulB)
			pdf.SetXY(right-pctW, yy)
			pdf.SetFont("Helvetica", "", 7.5)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(pctW, rowH, shareStr, "", 0, "R", false, 0, "")

			yy += rowH
			pdf.SetDrawColor(faintR, faintG, faintB)
			pdf.SetLineWidth(0.15)
			pdf.Line(left, yy, right, yy)
		}

		const totRowH = 7.2
		if yy+totRowH > pageBottom {
			pdf.AddPage()
			yy = 22
			drawRankHeader()
		}
		pdf.SetFillColor(tintR, tintG, tintB)
		pdf.Rect(left, yy, width, totRowH, "F")
		pdf.SetDrawColor(inkR, inkG, inkB)
		pdf.SetLineWidth(0.25)
		pdf.Line(left, yy, right, yy)
		pdf.SetFont("Helvetica", "B", tableFontSize)
		pdf.SetTextColor(inkR, inkG, inkB)
		pdf.SetXY(colX[0], yy)
		pdf.CellFormat(cols[0]-3, totRowH, "Total", "", 0, "L", false, 0, "")
		pdf.CellFormat(cols[1], totRowH, formatBytesReport(dl), "", 0, "R", false, 0, "")
		pdf.CellFormat(cols[2], totRowH, formatBytesReport(ul), "", 0, "R", false, 0, "")
		pdf.CellFormat(cols[3], totRowH, formatBytesReport(totalBytes), "", 0, "R", false, 0, "")
		pdf.SetFont("Helvetica", "", 7.2)
		pdf.SetTextColor(greyR, greyG, greyB)
		ratioSummary := "—"
		if totalBytes > 0 {
			ratioSummary = fmt.Sprintf("DL %.0f%% / UL %.0f%%", dlPct, ulPct)
		}
		pdf.CellFormat(cols[4], totRowH, safeText(pdf, ratioSummary), "", 0, "R", false, 0, "")
		yy += totRowH
		pdf.SetDrawColor(inkR, inkG, inkB)
		pdf.SetLineWidth(0.35)
		pdf.Line(left, yy, right, yy)
		pdf.SetLineWidth(0.2)
		yy += 5
	}

	// Build unified ordered card list so usage-only and series-only interfaces
	// are both rendered without dropping data.
	chartByLabel := make(map[string]TrafficChart, len(rep.Series))
	for _, c := range rep.Series {
		chartByLabel[c.Label] = c
	}
	seenLabel := make(map[string]bool, len(sorted)+len(rep.Series))
	cards := make([]trafficCardItem, 0, len(sorted)+len(rep.Series))
	for _, u := range sorted {
		key := u.Name
		if key == "" {
			key = "Interface " + u.IfIndex
		}
		chart, hasSeries := chartByLabel[key]
		seenLabel[key] = true
		cards = append(cards, trafficCardItem{
			Label:     key,
			Usage:     u,
			HasUsage:  true,
			Chart:     chart,
			HasSeries: hasSeries,
		})
	}
	for _, c := range rep.Series {
		if seenLabel[c.Label] {
			continue
		}
		cards = append(cards, trafficCardItem{
			Label:     c.Label,
			Chart:     c,
			HasSeries: true,
		})
	}

	yy = drawTrafficCards(pdf, rep, loc, cards, totalBytes, yy)

	// Methodology note stays quiet at the end of the report.
	const noteH = 26.0
	if yy+noteH > pageBottom {
		pdf.AddPage()
		yy = 22
	}
	pdf.SetDrawColor(faintR, faintG, faintB)
	pdf.SetLineWidth(0.2)
	pdf.Line(left, yy, right, yy)
	yy += 3.5
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "B", 6.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 3.4, "CATATAN METODOLOGI", "", 2, "L", false, 0, "")
	pdf.SetXY(left, yy+4)
	pdf.SetFont("Helvetica", "", 7.5)
	pdf.SetTextColor(bodyR, bodyG, bodyB)
	pdf.MultiCell(width, 3.8, safeText(pdf,
		"Angka volume dihitung dari integrasi sampel laju (bit/detik) dibagi 8; celah sampling "+
			"tidak diestimasi. 1 KB = 1024 byte (B/KB/MB/GB/TB/PB). Kecepatan bandwidth memakai basis "+
			"desimal (bps/kbps/Mbps/Gbps) dan dipisahkan per arah Download (DL) dan Upload (UL). "+
			"Rata-rata dihitung berbobot waktu (Σ nilai × durasi antar titik ÷ total durasi), jadi "+
			"sama dengan volume ÷ durasi. Angka utama Peak, Rata-rata, dan P95 pada kartu menampilkan "+
			"arah dominan agar tidak mencampur maksimum satu arah dengan jumlah dua arah. Peak dan P95 "+
			"diambil dari sampel mentah (persentil ke-95 seluruh sampel), sama populasi dengan Max/Min "+
			"di kartu grafik, bukan dari titik bucket."), "", "L", false)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// trafficCardItem joins an interface's volume row and plotted series into one
// self-contained editorial card.
type trafficCardItem struct {
	Label     string
	Usage     models.TrafficUsage
	HasUsage  bool
	Chart     TrafficChart
	HasSeries bool
}

// drawSplitBar draws a horizontal proportional DL/UL bar on a light neutral
// track. When both values are zero, only the quiet track is shown.
func drawSplitBar(pdf *gofpdf.Fpdf, x, y, w, h, dl, ul float64, dlR, dlG, dlB, ulR, ulG, ulB int) {
	pdf.SetFillColor(240, 240, 243)
	pdf.Rect(x, y, w, h, "F")
	total := dl + ul
	if total <= 0 {
		return
	}
	dlW := w * (dl / total)
	if dlW > 0 {
		pdf.SetFillColor(dlR, dlG, dlB)
		pdf.Rect(x, y, dlW, h, "F")
	}
	ulW := w - dlW
	if ulW > 0 {
		pdf.SetFillColor(ulR, ulG, ulB)
		pdf.Rect(x+dlW, y, ulW, h, "F")
	}
}

// drawTrafficCards renders one integrated card per interface: header with
// device-traffic share, a 4-column metric strip (Volume, Peak, Rata-rata, P95)
// broken down explicitly into DL and UL, and the rate chart directly beneath.
func drawTrafficCards(pdf *gofpdf.Fpdf, rep TrafficReport, loc *time.Location, cards []trafficCardItem, totalDeviceBytes, y float64) float64 {
	const (
		left       = reportLeft
		right      = reportRight
		width      = reportWidth
		pageBottom = 275.0
		padX       = 4.5
		padTop     = 4.0
		padBot     = 3.8
		innerW     = width - 2*padX
		axisW      = 14.0
		plotH      = 30.0
		legendH    = 4.8
		tickLabelH = 4.4
		emptyPlotH = 11.0
		metricH    = 17.2
		gapAfter   = 5.0
		headH      = 9.5
		gridLines  = 5
		titleLineH = 4.4
	)
	axisR, axisG, axisB := 203, 203, 208
	gridR, gridG, gridB := 240, 240, 243
	dlR, dlG, dlB := 21, 128, 61
	ulR, ulG, ulB := 185, 28, 28

	if len(cards) == 0 {
		sectionHead(pdf, left, right, width, y, "DETAIL PER INTERFACE", inkR, inkG, inkB, faintR, faintG, faintB)
		y = pdf.GetY() + 3.5
		pdf.SetXY(left, y)
		pdf.SetFont("Helvetica", "I", 8.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(width, 5, safeText(pdf, "Tidak ada data trafik untuk rentang ini."), "", 2, "L", false, 0, "")
		return y + 10
	}

	measureCard := func(item trafficCardItem) (headerH, chartAreaH, cardH, maxV float64) {
		shareVisible := item.HasUsage && totalDeviceBytes > 0
		titleMaxW := innerW
		if shareVisible {
			titleMaxW = innerW - 42
		}
		pdf.SetFont("Helvetica", "B", 9.6)
		titleLines := pdf.SplitLines([]byte(safeText(pdf, item.Label)), titleMaxW)
		if len(titleLines) == 0 {
			titleLines = [][]byte{[]byte(safeText(pdf, item.Label))}
		}
		headerH = math.Max(5.8, float64(len(titleLines))*titleLineH+1.6)
		if item.HasSeries {
			for _, p := range item.Chart.Download {
				maxV = math.Max(maxV, p.Value)
			}
			for _, p := range item.Chart.Upload {
				maxV = math.Max(maxV, p.Value)
			}
		}
		if maxV > 0 {
			chartAreaH = legendH + plotH + tickLabelH
		} else {
			chartAreaH = emptyPlotH
		}
		// padTop + header + rule gap (3.2) + metricH + divider gap (3.0) + chartAreaH + padBot
		cardH = padTop + headerH + 3.2 + metricH + 3.0 + chartAreaH + padBot
		return
	}

	// Never orphan the section heading without its first card.
	_, _, firstCardH, _ := measureCard(cards[0])
	if y+headH+firstCardH > pageBottom {
		pdf.AddPage()
		y = 22
	}
	sectionHead(pdf, left, right, width, y, "DETAIL PER INTERFACE", inkR, inkG, inkB, faintR, faintG, faintB)
	y = pdf.GetY() + 3.5

	for _, item := range cards {
		headerH, _, cardH, maxV := measureCard(item)
		if y+cardH > pageBottom {
			pdf.AddPage()
			y = 22
			sectionHead(pdf, left, right, width, y, "DETAIL PER INTERFACE (LANJUTAN)", inkR, inkG, inkB, faintR, faintG, faintB)
			y = pdf.GetY() + 3.5
		}

		innerX := left + padX
		innerRight := right - padX

		// Outer editorial card border.
		pdf.SetDrawColor(faintR, faintG, faintB)
		pdf.SetLineWidth(0.25)
		pdf.RoundedRect(left, y, width, cardH, 1.0, "1234", "D")

		// Card header: interface title left, share of total traffic right.
		curY := y + padTop
		pdf.SetXY(innerX, curY)
		pdf.SetFont("Helvetica", "B", 9.6)
		pdf.SetTextColor(inkR, inkG, inkB)
		shareVisible := item.HasUsage && totalDeviceBytes > 0
		titleMaxW := innerW
		if shareVisible {
			titleMaxW = innerW - 42
		}
		pdf.MultiCell(titleMaxW, titleLineH, safeText(pdf, item.Label), "", "L", false)
		if shareVisible {
			ifTotal := item.Usage.DownloadBytes + item.Usage.UploadBytes
			shareText := formatSharePct(ifTotal, totalDeviceBytes) + " dari total trafik"
			pdf.SetXY(innerRight-42, curY)
			pdf.SetFont("Helvetica", "", 7.5)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(42, titleLineH, safeText(pdf, shareText), "", 0, "R", false, 0, "")
		}

		ruleY := curY + headerH
		pdf.SetDrawColor(inkR, inkG, inkB)
		pdf.SetLineWidth(0.32)
		pdf.Line(innerX, ruleY, innerRight, ruleY)
		pdf.SetLineWidth(0.2)

		// 4-column metric strip: Volume | Peak | Rata-rata | P95.
		mTop := ruleY + 3.2
		colW := innerW / 4.0

		dlStats := trafficRateStats(item.Chart.Download, rep.From, item.Chart.DownloadExtremes)
		ulStats := trafficRateStats(item.Chart.Upload, rep.From, item.Chart.UploadExtremes)

		ifTotal := item.Usage.DownloadBytes + item.Usage.UploadBytes
		volMain := "—"
		volDL, volUL := "—", "—"
		if item.HasUsage {
			volMain = formatBytesReport(ifTotal)
			if ifTotal > 0 {
				volDL = fmt.Sprintf("%s (%.0f%%)", formatBytesReport(item.Usage.DownloadBytes), item.Usage.DownloadBytes/ifTotal*100)
				volUL = fmt.Sprintf("%s (%.0f%%)", formatBytesReport(item.Usage.UploadBytes), item.Usage.UploadBytes/ifTotal*100)
			} else {
				volDL = "0 B"
				volUL = "0 B"
			}
		}

		rateMetric := func(label string, dlVal, ulVal float64) (string, string, string, string, string) {
			if !item.HasSeries {
				return label, "—", "", "—", "—"
			}
			dom, tag := dominantRate(dlVal, ulVal)
			return label, formatRateCell(dom), tag, formatRateCell(dlVal), formatRateCell(ulVal)
		}

		type metricCol struct {
			label    string
			main     string
			mainTag  string
			dl, ul   string
			mutedVal bool
		}
		pLabel, pMain, pTag, pDL, pUL := rateMetric("PEAK", dlStats.Peak, ulStats.Peak)
		aLabel, aMain, aTag, aDL, aUL := rateMetric("RATA-RATA", dlStats.Avg, ulStats.Avg)
		qLabel, qMain, qTag, qDL, qUL := rateMetric("P95", dlStats.P95, ulStats.P95)

		mCols := []metricCol{
			{label: "VOLUME TERPAKAI", main: volMain, dl: volDL, ul: volUL, mutedVal: !item.HasUsage},
			{label: pLabel, main: pMain, mainTag: pTag, dl: pDL, ul: pUL, mutedVal: !item.HasSeries},
			{label: aLabel, main: aMain, mainTag: aTag, dl: aDL, ul: aUL, mutedVal: !item.HasSeries},
			{label: qLabel, main: qMain, mainTag: qTag, dl: qDL, ul: qUL, mutedVal: !item.HasSeries},
		}

		for i, mc := range mCols {
			cx := innerX + float64(i)*colW
			boxX := cx
			boxW := colW - 3.0
			if i > 0 {
				pdf.SetDrawColor(faintR, faintG, faintB)
				pdf.SetLineWidth(0.2)
				pdf.Line(cx, mTop+0.4, cx, mTop+metricH-0.4)
				boxX = cx + 3.0
				if i < len(mCols)-1 {
					boxW = colW - 6.0
				} else {
					boxW = colW - 3.0
				}
			}

			pdf.SetXY(boxX, mTop)
			pdf.SetFont("Helvetica", "B", 6.2)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(boxW, 3.2, safeText(pdf, mc.label), "", 0, "L", false, 0, "")

			pdf.SetXY(boxX, mTop+3.4)
			pdf.SetFont("Helvetica", "B", 10.5)
			if mc.mutedVal {
				pdf.SetTextColor(greyR, greyG, greyB)
			} else {
				pdf.SetTextColor(inkR, inkG, inkB)
			}
			mainTxt := safeText(pdf, mc.main)
			mainW := pdf.GetStringWidth(mainTxt)
			pdf.CellFormat(mainW+1.0, 5.2, mainTxt, "", 0, "L", false, 0, "")
			if mc.mainTag != "" {
				pdf.SetXY(boxX+mainW+1.4, mTop+4.3)
				pdf.SetFont("Helvetica", "", 6.4)
				pdf.SetTextColor(greyR, greyG, greyB)
				pdf.CellFormat(boxW-mainW-1.4, 3.8, safeText(pdf, mc.mainTag), "", 0, "L", false, 0, "")
			}

			// DL sub-line.
			pdf.SetXY(boxX, mTop+9.5)
			pdf.SetFont("Helvetica", "B", 6.4)
			pdf.SetTextColor(dlR, dlG, dlB)
			pdf.CellFormat(6.0, 3.6, "DL", "", 0, "L", false, 0, "")
			pdf.SetFont("Helvetica", "", 7.2)
			if mc.mutedVal {
				pdf.SetTextColor(greyR, greyG, greyB)
			} else {
				pdf.SetTextColor(bodyR, bodyG, bodyB)
			}
			pdf.CellFormat(boxW-6.0, 3.6, safeText(pdf, mc.dl), "", 0, "R", false, 0, "")

			// UL sub-line.
			pdf.SetXY(boxX, mTop+13.3)
			pdf.SetFont("Helvetica", "B", 6.4)
			pdf.SetTextColor(ulR, ulG, ulB)
			pdf.CellFormat(6.0, 3.6, "UL", "", 0, "L", false, 0, "")
			pdf.SetFont("Helvetica", "", 7.2)
			if mc.mutedVal {
				pdf.SetTextColor(greyR, greyG, greyB)
			} else {
				pdf.SetTextColor(bodyR, bodyG, bodyB)
			}
			pdf.CellFormat(boxW-6.0, 3.6, safeText(pdf, mc.ul), "", 0, "R", false, 0, "")
		}

		// Subtle divider separating metrics from embedded chart.
		chartTop := mTop + metricH + 3.0
		pdf.SetDrawColor(faintR, faintG, faintB)
		pdf.SetLineWidth(0.18)
		pdf.Line(innerX, chartTop-1.5, innerRight, chartTop-1.5)

		if maxV <= 0 {
			pdf.SetFillColor(tintR, tintG, tintB)
			pdf.Rect(innerX, chartTop, innerW, emptyPlotH, "F")
			pdf.SetXY(innerX, chartTop)
			pdf.SetFont("Helvetica", "I", 7.8)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(innerW, emptyPlotH, safeText(pdf, "Tidak ada data grafik pada rentang ini."), "", 0, "C", false, 0, "")
			y += cardH + gapAfter
			continue
		}

		plotLeft := innerX + axisW
		plotW := innerW - axisW
		step := niceRateStep(maxV, gridLines)
		tickCount := int(math.Ceil(maxV / step))
		if tickCount < 1 {
			tickCount = 1
		}
		niceMax := step * float64(tickCount)
		scale, unitLabel := rateAxisScale(step)

		// Top legend bar inside chart section: axis unit on left, DL/UL legend on right.
		pdf.SetFont("Helvetica", "B", 6.4)
		pdf.SetTextColor(bodyR, bodyG, bodyB)
		pdf.SetXY(innerX, chartTop+0.4)
		pdf.CellFormat(axisW-2.0, 3.4, unitLabel, "", 0, "R", false, 0, "")

		legendX := innerRight - 38
		legendY := chartTop + 2.0
		pdf.SetFont("Helvetica", "", 6.9)
		pdf.SetTextColor(bodyR, bodyG, bodyB)
		drawLegendItem(pdf, legendX, legendY, dlR, dlG, dlB, true)
		pdf.SetXY(legendX+5.2, chartTop+0.2)
		pdf.CellFormat(14.5, 3.6, "Download", "", 0, "L", false, 0, "")
		drawLegendItem(pdf, legendX+21.5, legendY, ulR, ulG, ulB, false)
		pdf.SetXY(legendX+26.7, chartTop+0.2)
		pdf.CellFormat(11.3, 3.6, "Upload", "", 0, "L", false, 0, "")

		top := chartTop + legendH
		bottom := top + plotH

		pdf.SetFont("Helvetica", "", 6.8)
		for i := 0; i <= tickCount; i++ {
			frac := float64(i) / float64(tickCount)
			gy := bottom - frac*plotH
			pdf.SetTextColor(bodyR, bodyG, bodyB)
			pdf.SetXY(innerX, gy-1.8)
			pdf.CellFormat(axisW-2.4, 3.6, fmt.Sprintf("%.0f", step*float64(i)/scale), "", 0, "R", false, 0, "")
			pdf.SetDrawColor(axisR, axisG, axisB)
			pdf.SetLineWidth(0.2)
			pdf.Line(plotLeft-1.0, gy, plotLeft, gy)
			if i > 0 {
				pdf.SetDrawColor(gridR, gridG, gridB)
				pdf.Line(plotLeft, gy, plotLeft+plotW, gy)
			}
		}

		pdf.SetDrawColor(axisR, axisG, axisB)
		pdf.SetLineWidth(0.2)
		pdf.Line(plotLeft, top, plotLeft, bottom)

		xAt := func(t time.Time) float64 {
			span := rep.To.Sub(rep.From).Seconds()
			if span <= 0 {
				return plotLeft
			}
			frac := t.Sub(rep.From).Seconds() / span
			return plotLeft + math.Max(0, math.Min(1, frac))*plotW
		}
		yAt := func(v float64) float64 {
			return bottom - math.Max(0, math.Min(1, v/niceMax))*plotH
		}

		// runs splits a series into unbroken stretches inside the window, so a
		// poll gap is left blank instead of bridged or filled.
		runs := func(points []TrafficPoint) [][]TrafficPoint {
			var out [][]TrafficPoint
			var current []TrafficPoint
			for _, p := range points {
				if p.TS.Before(rep.From) || p.TS.After(rep.To) {
					if len(current) > 1 {
						out = append(out, current)
					}
					current = nil
					continue
				}
				current = append(current, p)
			}
			if len(current) > 1 {
				out = append(out, current)
			}
			return out
		}

		// Draw download wash first, then both crisp strokes (download below,
		// upload on top) so overlapping traces stay distinct.
		pdf.SetFillColor(dlR, dlG, dlB)
		pdf.SetAlpha(0.08, "Normal")
		for _, run := range runs(item.Chart.Download) {
			pdf.MoveTo(xAt(run[0].TS), bottom)
			for _, p := range run {
				pdf.LineTo(xAt(p.TS), yAt(p.Value))
			}
			pdf.LineTo(xAt(run[len(run)-1].TS), bottom)
			pdf.ClosePath()
			pdf.DrawPath("F")
		}
		pdf.SetAlpha(1, "Normal")

		strokeSeries := func(points []TrafficPoint, r, g, b int, lw float64) {
			pdf.SetDrawColor(r, g, b)
			pdf.SetLineWidth(lw)
			pdf.SetLineJoinStyle("round")
			pdf.SetLineCapStyle("round")
			for _, run := range runs(points) {
				pdf.MoveTo(xAt(run[0].TS), yAt(run[0].Value))
				for _, p := range run[1:] {
					pdf.LineTo(xAt(p.TS), yAt(p.Value))
				}
				pdf.DrawPath("D")
			}
		}
		strokeSeries(item.Chart.Download, dlR, dlG, dlB, 0.45)
		strokeSeries(item.Chart.Upload, ulR, ulG, ulB, 0.38)

		pdf.SetDrawColor(axisR, axisG, axisB)
		pdf.SetLineWidth(0.25)
		pdf.Line(plotLeft, bottom, plotLeft+plotW, bottom)

		pdf.SetFont("Helvetica", "", 6.6)
		pdf.SetTextColor(greyR, greyG, greyB)
		span := rep.To.Sub(rep.From)
		const tickCountX = 4
		const tickW = 28.0
		for i := 0; i <= tickCountX; i++ {
			frac := float64(i) / tickCountX
			tx := plotLeft + frac*plotW
			pdf.SetDrawColor(axisR, axisG, axisB)
			pdf.SetLineWidth(0.2)
			pdf.Line(tx, bottom, tx, bottom+1.0)
			t := rep.From.Add(time.Duration(float64(span) * frac)).In(loc)
			label := formatChartTickTime(t, span)
			switch i {
			case 0:
				pdf.SetXY(tx, bottom+1.4)
				pdf.CellFormat(tickW, 3.2, safeText(pdf, label), "", 0, "L", false, 0, "")
			case tickCountX:
				pdf.SetXY(tx-tickW, bottom+1.4)
				pdf.CellFormat(tickW, 3.2, safeText(pdf, label), "", 0, "R", false, 0, "")
			default:
				pdf.SetXY(tx-tickW/2, bottom+1.4)
				pdf.CellFormat(tickW, 3.2, safeText(pdf, label), "", 0, "C", false, 0, "")
			}
		}

		y += cardH + gapAfter
	}
	return y
}

// drawLegendItem draws a key swatch matching the plot: filled wash+line for
// Download, crisp single stroke for Upload, both centered on the same y.
func drawLegendItem(pdf *gofpdf.Fpdf, x, y float64, r, g, b int, filled bool) {
	if filled {
		pdf.SetFillColor(r, g, b)
		pdf.SetAlpha(0.14, "Normal")
		pdf.Rect(x, y, 4.2, 1.5, "F")
		pdf.SetAlpha(1, "Normal")
		pdf.SetDrawColor(r, g, b)
		pdf.SetLineWidth(0.55)
		pdf.Line(x, y, x+4.2, y)
		return
	}
	pdf.SetDrawColor(r, g, b)
	pdf.SetLineWidth(0.5)
	pdf.Line(x, y, x+4.2, y)
}

// formatChartTickTime uses Indonesian month abbreviations so chart axes stay
// in the same language as the rest of the report.
func formatChartTickTime(t time.Time, span time.Duration) string {
	if span <= 36*time.Hour {
		return fmt.Sprintf("%02d:%02d", t.Hour(), t.Minute())
	}
	months := [...]string{"Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"}
	return fmt.Sprintf("%d %s %02d:%02d", t.Day(), months[t.Month()-1], t.Hour(), t.Minute())
}

// trafficRateStatsOf reduces a direction's samples; empty series reports zeros
// so an interface with no traffic still prints "0 bps" instead of a blank cell.
// Avg is the duration-weighted mean (same rule as /api/metrics): the chart
// points are equal-time samples, so a plain mean let a missing stretch of time
// vanish and disagreed with the Volume card in the same report (ROUTER TAMBAN
// if7, 7 days: 98.7 vs 89.8 Mbps). Peak and P95 stay sample-based.
func trafficRateStatsOf(points []TrafficPoint, from time.Time) TrafficRateStats {
	if len(points) == 0 {
		return TrafficRateStats{}
	}
	sum, peak := 0.0, 0.0
	for _, p := range points {
		sum += p.Value
		if p.Value > peak {
			peak = p.Value
		}
	}
	values := make([]float64, len(points))
	ms := make([]models.Metric, len(points))
	for i, p := range points {
		values[i] = p.Value
		ms[i] = models.Metric{Value: p.Value, TS: p.TS}
	}
	sort.Float64s(values)
	// ceil(0.95·n)-th value: with 20 samples the 19th (the 2nd-highest) — the
	// nearest-rank percentile, no interpolation needed for a report table.
	idx := int(math.Ceil(0.95*float64(len(values)))) - 1
	if idx < 0 {
		idx = 0
	}
	avg, ok := models.TimeWeightedMean(ms, from)
	if !ok {
		avg = sum / float64(len(values))
	}
	return TrafficRateStats{Peak: peak, Avg: avg, P95: values[idx]}
}

// trafficRateStats is trafficRateStatsOf plus the optional raw-sample Peak/P95
// override (see TrafficExtremes). Avg always comes from the time-weighted
// points, so it is the same number /api/metrics reports for the same window.
func trafficRateStats(points []TrafficPoint, from time.Time, e *TrafficExtremes) TrafficRateStats {
	st := trafficRateStatsOf(points, from)
	if e != nil {
		st.Peak = e.Peak
		st.P95 = e.P95
	}
	return st
}

// dominantRate picks the larger direction and labels it explicitly ("DL",
// "UL", or "DL/UL" on a tie) so a summary figure never mixes a single-direction
// max with a two-direction sum.
func dominantRate(dl, ul float64) (float64, string) {
	if dl <= 0 && ul <= 0 {
		return 0, ""
	}
	if dl > ul {
		return dl, "DL"
	}
	if ul > dl {
		return ul, "UL"
	}
	return dl, "DL/UL"
}

// TrafficFilename names the file after the interface(s) and the device host,
// so a folder of exports stays sortable without opening each PDF. One interface
// uses its name; several use "N-interface" because joining every name would
// outgrow the filesystem's useful length. The host falls back to the device name
// for hostless targets (script kinds).
func TrafficFilename(target models.Target, usage []models.TrafficUsage, from time.Time, loc *time.Location) string {
	host := targetHostString(target)
	if host == "" {
		host = target.Name
	}
	if host == "" {
		host = target.ID
	}
	part := "0-interface"
	switch len(usage) {
	case 0:
	case 1:
		part = usage[0].Name
		if part == "" {
			part = "interface-" + usage[0].IfIndex
		}
	default:
		part = fmt.Sprintf("%d-interface", len(usage))
	}
	return "traffic-" + slugName(host) + "-" + slugName(part) + "-" + from.In(loc).Format("20060102") + ".pdf"
}

// formatSharePct formats an interface's share of total traffic, showing
// "<0.1%" for non-zero links smaller than 0.05% so active ports never read 0%.
func formatSharePct(part, total float64) string {
	if total <= 0 || part <= 0 {
		return "0%"
	}
	pct := part / total * 100
	if pct < 0.05 {
		return "<0.1%"
	}
	return fmt.Sprintf("%.1f%%", pct)
}

// formatBytesReport scales a byte count to a short human label using binary
// units, matching how the sensor page prints volumes.
func formatBytesReport(v float64) string {
	if v <= 0 {
		return "0 B"
	}
	units := []string{"B", "KB", "MB", "GB", "TB", "PB"}
	idx := 0
	for v >= 1024 && idx < len(units)-1 {
		v /= 1024
		idx++
	}
	decimals := 2
	if v >= 100 {
		decimals = 0
	} else if v >= 10 {
		decimals = 1
	}
	return fmt.Sprintf("%s %s", trimZeros(fmt.Sprintf("%.*f", decimals, v)), units[idx])
}

// formatRateCell prints a bandwidth rate with explicit decimal SI units
// (bps/kbps/Mbps/Gbps) and adaptive precision so GB and Gbps can never be
// confused and values like 1.024 Gbps keep meaningful digits.
func formatRateCell(bps float64) string {
	if bps <= 0 {
		return "0 bps"
	}
	scale, unit := 1.0, "bps"
	switch {
	case bps >= 1e9:
		scale, unit = 1e9, "Gbps"
	case bps >= 1e6:
		scale, unit = 1e6, "Mbps"
	case bps >= 1e3:
		scale, unit = 1e3, "kbps"
	}
	v := bps / scale
	decimals := 2
	if unit == "bps" || v >= 100 {
		decimals = 0
	} else if v >= 10 {
		decimals = 1
	}
	return fmt.Sprintf("%s %s", trimZeros(fmt.Sprintf("%.*f", decimals, v)), unit)
}

// trimZeros removes trailing zeros after the decimal point.
func trimZeros(s string) string {
	if !strings.Contains(s, ".") {
		return s
	}
	return strings.TrimSuffix(strings.TrimRight(s, "0"), ".")
}

// niceRateStep picks the axis step for at most `lines` intervals: a value from
// 1/2/5 × 10ⁿ that is at least peak/lines. Every multiple of such a step is a
// whole number in whichever scale formatRate prints it, so the axis never shows
// a decimal.
func niceRateStep(peak float64, lines int) float64 {
	if peak <= 0 || lines <= 0 {
		return 1
	}
	raw := peak / float64(lines)
	exp := math.Floor(math.Log10(raw))
	base := math.Pow(10, exp)
	for _, m := range []float64{1, 2, 5, 10} {
		if step := m * base; step >= raw {
			return step
		}
	}
	return 10 * base
}

// rateAxisScale picks the axis unit from the tick step, so the whole axis
// shares one scale and label ("Mbps" with plain-number ticks 10/20/30) instead
// of repeating a suffix on every tick. Sub-k steps keep bit/s.
func rateAxisScale(step float64) (float64, string) {
	switch {
	case step >= 1e9:
		return 1e9, "Gbps"
	case step >= 1e6:
		return 1e6, "Mbps"
	case step >= 1e3:
		return 1e3, "kbps"
	default:
		return 1, "bps"
	}
}

func stringLabel(labels map[string]any, key string) string {
	if labels == nil {
		return ""
	}
	if v, ok := labels[key].(string); ok {
		return v
	}
	return ""
}
