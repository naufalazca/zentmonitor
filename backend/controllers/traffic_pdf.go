package controllers

import (
	"bytes"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jung-kurt/gofpdf"

	"zentmonitor/models"
)

// Report page geometry, shared by the layout and the chart drawing.
const (
	reportLeft  = 16.0
	reportRight = 194.0
	reportWidth = 178.0
)

// trafficPDF is the usage report for the sensor page: how many bytes each
// monitored interface moved over a range. Rates are stored as bps, so the byte
// totals come from integrating those samples server-side (models.TrafficUsage)
// rather than from anything the browser has on screen.
func (s *Server) trafficPDF(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	targetID := q.Get("target_id")
	if _, err := uuid.Parse(targetID); err != nil {
		writeError(w, http.StatusBadRequest, "invalid target_id")
		return
	}
	target, err := s.Targets.Get(r.Context(), targetID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	if !canAccessTarget(r, target) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}

	from, err := parseTime(q.Get("from"))
	if err != nil || from.IsZero() {
		writeError(w, http.StatusBadRequest, "invalid from")
		return
	}
	to, err := parseTime(q.Get("to"))
	if err != nil || to.IsZero() {
		writeError(w, http.StatusBadRequest, "invalid to")
		return
	}
	if !to.After(from) {
		writeError(w, http.StatusBadRequest, "to must be after from")
		return
	}

	var interfaces []string
	for _, part := range strings.Split(q.Get("interfaces"), ",") {
		if part = strings.TrimSpace(part); part != "" {
			interfaces = append(interfaces, part)
		}
	}

	filter := models.MetricFilter{
		TargetID:    target.ID,
		CorporateID: corporateScope(r),
		From:        from,
		To:          to,
	}
	usage, err := s.Metrics.TrafficUsage(r.Context(), filter, interfaces)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	from, to = filter.Window()

	// The chart mirrors the sensor dialog's line: the points the UI plots over
	// the same window, not the byte totals above.
	pointFilter := filter
	pointFilter.Metric = "ifInOctets,ifOutOctets"
	points, err := s.Metrics.Query(r.Context(), pointFilter)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	loc := displayLocation(q.Get("tz"))
	report, err := buildTrafficPDF(trafficReport{
		Company:  s.CompanyName,
		LogoPath: s.CompanyLogoPath,
		Target:   target,
		From:     from,
		To:       to,
		Loc:      loc,
		Usage:    usage,
		Series:   buildTrafficSeries(points, interfaces),
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}

	filename := trafficFilename(target, usage, from, loc)
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(report)
}

type trafficReport struct {
	Company  string
	LogoPath string
	Target   models.Target
	From     time.Time
	To       time.Time
	Loc      *time.Location
	Usage    []models.TrafficUsage
	Series   []trafficChart
}

// trafficChart is one interface's plotted history: the same download/upload
// lines the sensor dialog draws, kept as timestamped bps samples.
type trafficChart struct {
	Label    string
	Download []trafficPoint
	Upload   []trafficPoint
}

type trafficPoint struct {
	TS    time.Time
	Value float64
}

// trafficRateStats summarizes one direction's samples the way a PRTG report
// does: peak, mean, and the 95th percentile. Computed from the same bucketed
// points the chart draws, so no table number can sit above a peak the graph
// never showed (the raw-vs-bucketed contradiction buildStatsQuery documents).
type trafficRateStats struct {
	Peak float64
	Avg  float64
	P95  float64
}

// trafficRateStatsOf reduces a direction's samples; empty series reports zeros
// so an interface with no traffic still prints "0" instead of a blank cell.
func trafficRateStatsOf(points []trafficPoint) trafficRateStats {
	if len(points) == 0 {
		return trafficRateStats{}
	}
	sum, peak := 0.0, 0.0
	for _, p := range points {
		sum += p.Value
		if p.Value > peak {
			peak = p.Value
		}
	}
	values := make([]float64, len(points))
	for i, p := range points {
		values[i] = p.Value
	}
	sort.Float64s(values)
	// ceil(0.95·n)-th value: with 20 samples the 19th (the 2nd-highest) — the
	// nearest-rank percentile, no interpolation needed for a report table.
	idx := int(math.Ceil(0.95*float64(len(values)))) - 1
	if idx < 0 {
		idx = 0
	}
	return trafficRateStats{Peak: peak, Avg: sum / float64(len(values)), P95: values[idx]}
}

// combinedRateStats folds download+upload into one line's stats: the peak over
// both directions and the mean of the per-sample combined rate, approximated
// as dl.Avg + ul.Avg (each sample is a mean rate over the same interval, so
// the sums align).
func combinedRateStats(dl, ul trafficRateStats) trafficRateStats {
	peak := math.Max(dl.Peak, ul.Peak)
	p95 := math.Max(dl.P95, ul.P95)
	return trafficRateStats{Peak: peak, Avg: dl.Avg + ul.Avg, P95: p95}
}

// buildTrafficSeries splits the queried points into one chart per interface,
// download and upload kept apart so each line gets its own color. Stored values
// are already bit/s rates (the poller converts octets before insert), so the
// chart plots them as-is.
func buildTrafficSeries(points []models.Metric, interfaces []string) []trafficChart {
	wanted := make(map[string]bool, len(interfaces))
	for _, id := range interfaces {
		wanted[id] = true
	}
	byIndex := make(map[string]*trafficChart)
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
			chart = &trafficChart{Label: name}
			byIndex[id] = chart
			order = append(order, id)
		}
		point := trafficPoint{TS: p.TS, Value: p.Value}
		switch p.Metric {
		case "ifInOctets":
			chart.Download = append(chart.Download, point)
		case "ifOutOctets":
			chart.Upload = append(chart.Upload, point)
		}
	}
	out := make([]trafficChart, 0, len(order))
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

func stringLabel(labels map[string]any, key string) string {
	if labels == nil {
		return ""
	}
	if v, ok := labels[key].(string); ok {
		return v
	}
	return ""
}

// buildTrafficPDF lays out the usage report in the same document language as
// the RFO: brand header, title, a range line, three stat figures and a table of
// interfaces sorted by total usage.
func buildTrafficPDF(rep trafficReport) ([]byte, error) {
	pdf := gofpdf.New("P", "mm", "A4", "")
	pdf.SetMargins(16, 16, 16)
	pdf.SetAutoPageBreak(true, 20)
	pdf.SetTitle("Laporan Trafik - "+rep.Target.Name, true)
	pdf.SetAuthor(rep.Company, true)
	pdf.SetCreator("ZentMonitor", true)

	const (
		left  = reportLeft
		right = reportRight
		width = reportWidth
	)
	navyR, navyG, navyB := 30, 41, 59
	greyR, greyG, greyB := 100, 116, 139
	accentR, accentG, accentB := 37, 99, 235
	borderR, borderG, borderB := 226, 232, 240

	pdf.SetFooterFunc(func() {
		pdf.SetY(-16)
		pdf.SetDrawColor(borderR, borderG, borderB)
		pdf.SetLineWidth(0.2)
		pdf.Line(left, pdf.GetY(), right, pdf.GetY())
		pdf.SetY(-13)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.SetX(left)
		pdf.CellFormat(width/2, 4, safeText(pdf, "Digenerate otomatis oleh ZentMonitor"), "", 0, "L", false, 0, "")
		pdf.CellFormat(width/2, 4, fmt.Sprintf("Halaman %d", pdf.PageNo()), "", 0, "R", false, 0, "")
	})

	pdf.AddPage()
	headerBottom := pdfBrandHeader(pdf, rep.Company, "Laporan Penggunaan Trafik", rep.LogoPath)

	yy := headerBottom + 4
	pdf.SetDrawColor(accentR, accentG, accentB)
	pdf.SetLineWidth(0.7)
	pdf.Line(left, yy, right, yy)
	pdf.SetLineWidth(0.2)

	yy += 9
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "B", 20)
	pdf.SetTextColor(navyR, navyG, navyB)
	pdf.CellFormat(width, 10, safeText(pdf, "Penggunaan Trafik"), "", 2, "L", false, 0, "")
	pdf.SetFont("Helvetica", "", 10)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 5, safeText(pdf, rep.Target.Name), "", 2, "L", false, 0, "")

	yy = pdf.GetY() + 6
	sectionHead(pdf, left, right, width, yy, "RENTANG WAKTU", accentR, accentG, accentB, borderR, borderG, borderB)
	yy = pdf.GetY() + 4
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "", 10.5)
	pdf.SetTextColor(navyR, navyG, navyB)
	pdf.CellFormat(width, 5.2, safeText(pdf,
		formatIDTime(rep.From.In(rep.Loc))+"  —  "+formatIDTime(rep.To.In(rep.Loc))),
		"", 2, "L", false, 0, "")
	pdf.SetFont("Helvetica", "", 8.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 4.5, safeText(pdf,
		"Durasi "+formatDurationFormal(rep.To.Sub(rep.From))), "", 2, "L", false, 0, "")

	var dl, ul float64
	for _, u := range rep.Usage {
		dl += u.DownloadBytes
		ul += u.UploadBytes
	}

	yy = pdf.GetY() + 5
	sectionHead(pdf, left, right, width, yy, "RINGKASAN", accentR, accentG, accentB, borderR, borderG, borderB)
	statTop := pdf.GetY() + 5
	stats := []struct{ label, value, sub string }{
		{"Total Download", formatBytesReport(dl), fmt.Sprintf("%d interface", len(rep.Usage))},
		{"Total Upload", formatBytesReport(ul), fmt.Sprintf("%d interface", len(rep.Usage))},
		{"Total Trafik", formatBytesReport(dl + ul), "download + upload"},
	}
	colGap := 8.0
	colW2 := (width - 2*colGap) / 3
	for i, c := range stats {
		x := left + float64(i)*(colW2+colGap)
		if i > 0 {
			pdf.SetDrawColor(borderR, borderG, borderB)
			pdf.SetLineWidth(0.2)
			pdf.Line(x-colGap/2, statTop, x-colGap/2, statTop+15)
		}
		pdf.SetXY(x, statTop)
		pdf.SetFont("Helvetica", "B", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(colW2, 4, safeText(pdf, strings.ToUpper(c.label)), "", 2, "L", false, 0, "")
		pdf.SetXY(x, statTop+4.5)
		pdf.SetFont("Helvetica", "B", 16)
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.CellFormat(colW2, 8, safeText(pdf, c.value), "", 2, "L", false, 0, "")
		pdf.SetXY(x, statTop+13)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(colW2, 4, safeText(pdf, c.sub), "", 0, "L", false, 0, "")
	}
	yy = statTop + 21
	yy = drawTrafficCharts(pdf, rep, yy)

	sectionHead(pdf, left, right, width, yy, "PER INTERFACE", accentR, accentG, accentB, borderR, borderG, borderB)
	yy = pdf.GetY() + 3

	// Table geometry: name takes the slack, the numeric columns are fixed so a
	// long interface name wraps instead of pushing the numbers around. Rate
	// columns are narrower than byte columns — formatted rates are short
	// ("650 M", "1.2 G").
	nameW := width - 28 - 26 - 26 - 26 - 24 - 24
	cols := []float64{nameW, 28, 26, 26, 26, 24, 24}
	colX := []float64{left, left + nameW, left + nameW + 28, left + nameW + 54,
		left + nameW + 80, left + nameW + 106, left + nameW + 130}

	pdf.SetFillColor(248, 250, 252)
	pdf.SetDrawColor(borderR, borderG, borderB)
	pdf.SetFont("Helvetica", "B", 8)
	pdf.SetTextColor(greyR, greyG, greyB)
	headers := []string{"INTERFACE", "DOWNLOAD", "UPLOAD", "TOTAL", "PEAK", "AVG", "P95"}
	pdf.SetXY(left, yy)
	for i, h := range headers {
		align := "L"
		if i > 0 {
			align = "R"
		}
		pdf.CellFormat(cols[i], 8, safeText(pdf, h), "", 0, align, true, 0, "")
	}
	yy += 8
	pdf.Line(left, yy, right, yy)

	if len(rep.Usage) == 0 {
		pdf.SetXY(left, yy+4)
		pdf.SetFont("Helvetica", "I", 9.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(width, 6, safeText(pdf, "Tidak ada data trafik untuk rentang ini."), "", 2, "L", false, 0, "")
		yy += 10
	}

	sorted := append([]models.TrafficUsage(nil), rep.Usage...)
	sort.SliceStable(sorted, func(i, j int) bool {
		return sorted[i].DownloadBytes+sorted[i].UploadBytes >
			sorted[j].DownloadBytes+sorted[j].UploadBytes
	})
	// Rate stats ride on the same identity the usage rows use (ifIndex →
	// chart label), so a table row carries its own peak/avg/p95 next to the
	// bytes it moved. Charts missing an interface report zeros.
	statsByID := make(map[string]trafficRateStats, len(rep.Series))
	{
		byIndex := make(map[string]trafficChart, len(rep.Series))
		for _, c := range rep.Series {
			byIndex[c.Label] = c
		}
		for _, u := range rep.Usage {
			chart, ok := byIndex[u.Name]
			if !ok {
				continue
			}
			statsByID[u.IfIndex] = combinedRateStats(
				trafficRateStatsOf(chart.Download), trafficRateStatsOf(chart.Upload))
		}
	}
	pdf.SetFont("Helvetica", "", 9.5)
	for _, u := range sorted {
		rowH := 7.5
		if yy+rowH > 270 {
			pdf.AddPage()
			yy = 20
		}
		name := u.Name
		if name == "" {
			name = "Interface " + u.IfIndex
		}
		stats := statsByID[u.IfIndex]
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.SetXY(colX[0], yy)
		pdf.CellFormat(cols[0]-2, rowH, safeText(pdf, name), "", 0, "L", false, 0, "")
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(cols[1], rowH, formatBytesReport(u.DownloadBytes), "", 0, "R", false, 0, "")
		pdf.CellFormat(cols[2], rowH, formatBytesReport(u.UploadBytes), "", 0, "R", false, 0, "")
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.SetFont("Helvetica", "B", 9.5)
		pdf.CellFormat(cols[3], rowH, formatBytesReport(u.DownloadBytes+u.UploadBytes), "", 0, "R", false, 0, "")
		pdf.SetFont("Helvetica", "", 9.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(cols[4], rowH, formatRateCell(stats.Peak), "", 0, "R", false, 0, "")
		pdf.CellFormat(cols[5], rowH, formatRateCell(stats.Avg), "", 0, "R", false, 0, "")
		pdf.CellFormat(cols[6], rowH, formatRateCell(stats.P95), "", 0, "R", false, 0, "")
		pdf.Ln(rowH)
		yy += rowH
		pdf.SetDrawColor(borderR, borderG, borderB)
		pdf.SetLineWidth(0.15)
		pdf.Line(left, yy, right, yy)
	}

	pdf.SetY(yy + 8)
	pdf.SetFont("Helvetica", "I", 8)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.MultiCell(width, 4, safeText(pdf,
		"Angka byte dihitung dari integrasi sampel laju (bit/detik) pada rentang di atas, "+
			"dibagi 8. Celah sampling dihitung sebagai lebih sedikit trafik, bukan estimasi. "+
			"Peak/Avg/P95 dihitung dari titik yang sama dengan grafik: peak = sampel tertinggi, "+
			"avg = rata-rata, P95 = persentil ke-95 (95% waktu di bawah nilai ini). "+
			"1 KB = 1024 byte."), "", "L", false)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// drawTrafficCharts renders one line chart per interface below the summary.
// gofpdf has no chart primitives, so the plot is drawn directly: horizontal
// grid lines with a bps axis on the left (values right-aligned, the unit label
// above them so it never collides with a tick), a light area fill under each
// line, and three time ticks. Download is green and upload red, the same pair
// the sensor board uses. Returns the y after the last chart.
func drawTrafficCharts(pdf *gofpdf.Fpdf, rep trafficReport, y float64) float64 {
	if len(rep.Series) == 0 {
		return y
	}
	const (
		left  = reportLeft
		right = reportRight
		width = reportWidth
	)
	greyR, greyG, greyB := 100, 116, 139
	gridR, gridG, gridB := 237, 240, 244
	borderR, borderG, borderB := 226, 232, 240
	navyR, navyG, navyB := 30, 41, 59

	sectionHead(pdf, left, right, width, y, "GRAFIK TRAFIK", 37, 99, 235, borderR, borderG, borderB)
	y = pdf.GetY() + 5

	const (
		axisW  = 28.0 // left gutter for the bps tick labels
		titleH = 12.0 // interface name row + unit row above the plot
		plotH  = 42.0 // drawing height per interface
		labelH = 5.0  // time labels under the plot
		plotW  = width - axisW
		blockH = titleH + plotH + labelH + 11
		// 5 lines divide every nice maximum (1/2/5 × 10ⁿ) into whole numbers,
		// so the axis never prints a decimal.
		gridLines  = 5
		downloadRR = 22
		downloadGG = 163
		downloadBB = 74
		uploadRR   = 220
		uploadGG   = 38
		uploadBB   = 38
	)

	loc := rep.Loc
	if loc == nil {
		loc = time.UTC
	}

	for _, chart := range rep.Series {
		if y+blockH > 268 {
			pdf.AddPage()
			y = 20
		}

		plotLeft := left + axisW
		// Row 1: interface name on its own line, legend right-aligned on the
		// same baseline so the plot below starts clean.
		pdf.SetXY(left, y)
		pdf.SetFont("Helvetica", "B", 9.5)
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.CellFormat(axisW+plotW-46, 5.5, safeText(pdf, chart.Label), "", 0, "L", false, 0, "")
		legendX := left + axisW + plotW - 44
		legendY := y + 3
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		drawLegendItem(pdf, legendX, legendY, downloadRR, downloadGG, downloadBB)
		pdf.SetXY(legendX+6, y+1)
		pdf.CellFormat(15, 4, "Download", "", 0, "L", false, 0, "")
		drawLegendItem(pdf, legendX+23, legendY, uploadRR, uploadGG, uploadBB)
		pdf.SetXY(legendX+29, y+1)
		pdf.CellFormat(13, 4, "Upload", "", 0, "L", false, 0, "")

		top := y + titleH
		bottom := top + plotH

		// Row 2: the unit sits in the axis gutter, right-aligned with the tick
		// column, clear of both the title and the topmost tick. Bold so the
		// scale of every tick below ("10 M", "20 M"…) reads as Mbps at a glance.
		pdf.SetFont("Helvetica", "B", 7.5)
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.SetXY(left, top-5)
		pdf.CellFormat(axisW-2, 4, "Mbps", "", 0, "R", false, 0, "")

		maxV := 0.0
		for _, p := range chart.Download {
			maxV = math.Max(maxV, p.Value)
		}
		for _, p := range chart.Upload {
			maxV = math.Max(maxV, p.Value)
		}
		if maxV <= 0 {
			pdf.SetXY(plotLeft, top)
			pdf.SetFont("Helvetica", "I", 9)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(plotW, plotH, safeText(pdf, "Tidak ada data pada rentang ini."), "", 0, "C", false, 0, "")
			y = bottom + labelH + 6
			continue
		}
		// Ticks land on multiples of a 1/2/5 × 10ⁿ step, so every label reads as
		// a whole number ("10 M", not "12.5 M") and the top of the axis is the
		// last tick, not an unrelated round number.
		step := niceRateStep(maxV, gridLines)
		tickCount := int(math.Ceil(maxV / step))
		if tickCount < 1 {
			tickCount = 1
		}
		niceMax := step * float64(tickCount)

		// One scale for the whole axis, printed once in the unit row: ticks are
		// plain numbers ("40", "30"…) under "Mbps" instead of a repeated
		// suffix that made the gutter cramped and the scale easy to miss.
		scale, unitLabel := rateAxisScale(step)
		pdf.SetFont("Helvetica", "B", 7.5)
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.SetXY(left, top-5)
		pdf.CellFormat(axisW-2, 4, unitLabel, "", 0, "R", false, 0, "")

		// Y axis line plus small outward ticks, so the labels sit on a real
		// scale instead of floating beside the plot.
		pdf.SetDrawColor(203, 213, 225)
		pdf.SetLineWidth(0.2)
		pdf.Line(plotLeft, top, plotLeft, bottom)

		pdf.SetFont("Helvetica", "", 8)
		for i := 0; i <= tickCount; i++ {
			frac := float64(i) / float64(tickCount)
			gy := bottom - frac*plotH
			pdf.SetTextColor(71, 85, 105)
			pdf.SetXY(left, gy-2.1)
			pdf.CellFormat(axisW-4, 4.2, fmt.Sprintf("%.0f", step*float64(i)/scale), "", 0, "R", false, 0, "")
			pdf.SetDrawColor(203, 213, 225)
			pdf.SetLineWidth(0.2)
			pdf.Line(plotLeft-1.2, gy, plotLeft, gy)
			pdf.SetDrawColor(gridR, gridG, gridB)
			pdf.Line(plotLeft, gy, plotLeft+plotW, gy)
		}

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
		runs := func(points []trafficPoint) [][]trafficPoint {
			var out [][]trafficPoint
			var current []trafficPoint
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

		// Area fill first (light), then the stroke, so the line stays crisp.
		drawSeries := func(points []trafficPoint, r, g, b int) {
			pdf.SetFillColor(r, g, b)
			pdf.SetAlpha(0.08, "Normal")
			for _, run := range runs(points) {
				pdf.MoveTo(xAt(run[0].TS), bottom)
				for _, p := range run {
					pdf.LineTo(xAt(p.TS), yAt(p.Value))
				}
				pdf.LineTo(xAt(run[len(run)-1].TS), bottom)
				pdf.ClosePath()
				pdf.DrawPath("F")
			}
			pdf.SetAlpha(1, "Normal")

			pdf.SetDrawColor(r, g, b)
			pdf.SetLineWidth(0.45)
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
		drawSeries(chart.Upload, uploadRR, uploadGG, uploadBB)
		drawSeries(chart.Download, downloadRR, downloadGG, downloadBB)

		// Baseline under the plot, in the border tone, to close the frame.
		pdf.SetDrawColor(borderR, borderG, borderB)
		pdf.SetLineWidth(0.25)
		pdf.Line(plotLeft, bottom, plotLeft+plotW, bottom)

		// Three time ticks: start, midpoint, end.
		pdf.SetFont("Helvetica", "", 7)
		pdf.SetTextColor(greyR, greyG, greyB)
		mid := rep.From.Add(rep.To.Sub(rep.From) / 2)
		tick := func(t time.Time) string { return t.In(loc).Format("02 Jan 15:04") }
		const tickW = 34.0
		pdf.SetXY(plotLeft, bottom+1.6)
		pdf.CellFormat(tickW, 4, tick(rep.From), "", 0, "L", false, 0, "")
		pdf.SetXY(plotLeft+plotW/2-tickW/2, bottom+1.6)
		pdf.CellFormat(tickW, 4, tick(mid), "", 0, "C", false, 0, "")
		pdf.SetXY(plotLeft+plotW-tickW, bottom+1.6)
		pdf.CellFormat(tickW, 4, tick(rep.To), "", 0, "R", false, 0, "")

		y = bottom + labelH + 6
	}
	return y
}

// drawLegendItem draws a short key line for the chart legend.
func drawLegendItem(pdf *gofpdf.Fpdf, x, y float64, r, g, b int) {
	pdf.SetDrawColor(r, g, b)
	pdf.SetLineWidth(0.8)
	pdf.Line(x, y, x+4.5, y)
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

// formatRateCell prints one table rate value with the same k/M/G scaling as
// the chart axis, so a table cell and the plotted line read the same numbers.
func formatRateCell(bps float64) string {
	if bps == 0 {
		return "0"
	}
	scale, unit := 1.0, ""
	switch {
	case bps >= 1e9:
		scale, unit = 1e9, "G"
	case bps >= 1e6:
		scale, unit = 1e6, "M"
	case bps >= 1e3:
		scale, unit = 1e3, "k"
	}
	return fmt.Sprintf("%s %s", trimZeros(fmt.Sprintf("%.1f", bps/scale)), unit)
}

// trafficFilename names the file after the interface(s) and the device host,
// so a folder of exports stays sortable without opening each PDF. One interface
// uses its name; several use "N-interface" because joining every name would
// outgrow the filesystem's useful length. The host falls back to the device name
// for hostless targets (script kinds).
func trafficFilename(target models.Target, usage []models.TrafficUsage, from time.Time, loc *time.Location) string {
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

func trimZeros(s string) string {
	if !strings.Contains(s, ".") {
		return s
	}
	return strings.TrimSuffix(strings.TrimRight(s, "0"), ".")
}
