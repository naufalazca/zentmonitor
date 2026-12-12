package controllers

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jung-kurt/gofpdf"

	"zentmonitor/models"
)

// incidentPDF renders a single RFO report. Downtime/unknown are measured from
// availability samples only inside the incident window, so a poll gap cannot be
// read as downtime. Ongoing incidents use now as the end and are labelled as
// such rather than implying recovery.
func (s *Server) incidentPDF(w http.ResponseWriter, r *http.Request) {
	if _, err := uuid.Parse(chi.URLParam(r, "id")); err != nil {
		writeError(w, http.StatusBadRequest, "invalid incident id")
		return
	}

	inc, ok := s.findIncident(w, r)
	if !ok {
		return
	}

	target, err := s.Targets.Get(r.Context(), inc.TargetID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	scope := corporateScope(r)
	if scope != "" && (target.CorporateID == nil || *target.CorporateID != scope) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}

	// The report is read by an operator in their own zone, so render wall-clock
	// times in the browser's IANA zone instead of the container's (usually UTC).
	loc := displayLocation(r.URL.Query().Get("tz"))

	now := time.Now().UTC()
	end := now
	ongoing := inc.EndedAt == nil
	if !ongoing {
		end = inc.EndedAt.UTC()
	}
	if !end.After(inc.StartedAt) {
		end = inc.StartedAt.Add(time.Second)
	}

	report, err := s.Metrics.AvailabilityAt(r.Context(), scope, target.ID, inc.StartedAt, end)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	// A missing action log is not a report failure; anything else aborts the
	// render so the operator does not ship a partially filled document.
	actions, err := s.Incidents.ListActions(r.Context(), inc.ID, scope)
	if err != nil && !errors.Is(err, models.ErrNotFound) {
		writeServiceError(w, err)
		return
	}

	// Photos are embedded, not linked: the PDF must stay self-contained for
	// archiving. Cap the count so a photo-heavy incident cannot push the file
	// past a size operators can still email.
	photos := map[string][]byte{}
	embedded := 0
	if s.Storage.Enabled() {
		for _, act := range actions {
			if act.PhotoKey == nil {
				continue
			}
			if embedded >= 12 {
				log.Printf("incident pdf: photo cap reached, skipping embed for action %s", act.ID)
				continue
			}
			data, _, err := s.Incidents.ActionPhoto(r.Context(), inc.ID, act.ID, scope, s.Storage)
			if err != nil {
				continue
			}
			photos[act.ID] = data
			embedded++
		}
	}

	pdf, err := buildIncidentPDF(pdfReport{
		Company:  s.CompanyName,
		LogoPath: s.CompanyLogoPath,
		Incident: inc,
		Target:   target,
		Ongoing:  ongoing,
		Now:      now,
		End:      end,
		Loc:      loc,
		Summary:  report,
		Actions:  actions,
		Photos:   photos,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}

	filename := pdfFilename(target.Name, inc.StartedAt, loc)
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pdf)
}

// findIncident loads the incident by id and answers 404 on any failure, so a
// scoped caller cannot distinguish a missing incident from another corporate's.
func (s *Server) findIncident(w http.ResponseWriter, r *http.Request) (models.Incident, bool) {
	id := chi.URLParam(r, "id")
	inc, err := s.Incidents.Get(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "not found")
		return models.Incident{}, false
	}
	return inc, true
}

type pdfReport struct {
	Company  string
	LogoPath string
	Incident models.Incident
	Target   models.Target
	Ongoing  bool
	Now      time.Time
	End      time.Time
	Loc      *time.Location
	Summary  models.TargetAvailability
	Actions  []models.IncidentAction
	Photos   map[string][]byte
}

// displayLocation resolves the zone the report should print in. An unknown or
// missing zone falls back to the server's local zone, which keeps older links
// working; the container has no tzdata, so that normally means UTC.
func displayLocation(tz string) *time.Location {
	if tz != "" {
		if loc, err := time.LoadLocation(tz); err == nil {
			return loc
		}
	}
	return time.Local
}

// buildIncidentPDF lays out a clean one-page RFO report: brand header, a status
// badge, a metadata grid, impact stat cards, and the RFO note box. Text falls
// back to ASCII-safe if the core font cannot encode a rune (gofpdf's built-in
// fonts are Latin-1 only).
func buildIncidentPDF(rep pdfReport) ([]byte, error) {
	pdf := gofpdf.New("P", "mm", "A4", "")
	pdf.SetMargins(16, 16, 16)
	pdf.SetAutoPageBreak(true, 20)
	pdf.SetTitle("Laporan Gangguan (RFO) - "+rep.Target.Name, true)
	pdf.SetAuthor(rep.Company, true)
	pdf.SetCreator("ZentMonitor", true)

	const (
		left  = 16.0
		right = 194.0
		width = 178.0
	)

	// Palette: quiet neutral surfaces with one accent, so the report reads as a
	// document rather than a default template.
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

	// --- Brand header: logo + publisher name ---
	headerBottom := pdfBrandHeader(pdf, rep.Company, "Laporan Gangguan - Reason For Outage", rep.LogoPath)

	// Accent rule under the header.
	yy := headerBottom + 4
	pdf.SetDrawColor(accentR, accentG, accentB)
	pdf.SetLineWidth(0.7)
	pdf.Line(left, yy, right, yy)
	pdf.SetLineWidth(0.2)

	// --- Title + status badge ---
	yy += 9
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "B", 20)
	pdf.SetTextColor(navyR, navyG, navyB)
	pdf.CellFormat(width-46, 10, safeText(pdf, "Laporan Gangguan"), "", 0, "L", false, 0, "")

	badge := "BERLANGSUNG"
	bcR, bcG, bcB := 217, 119, 6
	if !rep.Ongoing {
		badge = "SELESAI"
		bcR, bcG, bcB = 22, 163, 74
	}
	pdf.SetFont("Helvetica", "B", 8)
	bw := pdf.GetStringWidth(badge) + 10
	bx := right - bw
	by := yy + 1.7
	pdf.SetFillColor(bcR, bcG, bcB)
	pdf.RoundedRect(bx, by, bw, 7, 3.5, "1234", "F")
	pdf.SetXY(bx, by)
	pdf.SetTextColor(255, 255, 255)
	pdf.CellFormat(bw, 7, badge, "", 0, "C", false, 0, "")

	yy += 11
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "", 10)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 5, safeText(pdf, "Reason For Outage (RFO)"), "", 2, "L", false, 0, "")

	// --- Section: incident detail grid ---
	yy += 6
	sectionHead(pdf, left, right, width, yy, "DETAIL INSIDEN", accentR, accentG, accentB, borderR, borderG, borderB)
	yy = pdf.GetY() + 3

	colW := (width - 10) / 2
	rightX := left + colW + 10
	field := func(x, fy float64, label, value string) float64 {
		pdf.SetXY(x, fy)
		pdf.SetFont("Helvetica", "B", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(colW, 4, strings.ToUpper(safeText(pdf, label)), "", 2, "L", false, 0, "")
		pdf.SetXY(x, fy+4)
		pdf.SetFont("Helvetica", "", 10.5)
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.MultiCell(colW, 5.2, safeText(pdf, value), "", "L", false)
		return pdf.GetY()
	}
	row := func(l1, v1, l2, v2 string) {
		y1 := field(left, yy, l1, v1)
		y2 := y1
		if l2 != "" {
			y2 = field(rightX, yy, l2, v2)
		}
		if y2 > y1 {
			yy = y2
		} else {
			yy = y1
		}
		yy += 3.5
	}

	host := targetHostString(rep.Target)
	if host == "" {
		host = rep.Target.Name
	}
	endLabel := formatIDTime(rep.End.In(rep.Loc))
	if rep.Ongoing {
		endLabel = "Masih berlangsung (per " + formatIDTime(rep.Now.In(rep.Loc)) + ")"
	}

	// Incident id leads the block, then a clean two-column detail grid.
	yy = field(left, yy, "ID Insiden", rep.Incident.ID) + 3.5
	row("Device", rep.Target.Name, "Host", host)
	row("Mulai", formatIDTime(rep.Incident.StartedAt.In(rep.Loc)), "Akhir", endLabel)

	// --- Section: impact stat cards ---
	yy += 3
	sectionHead(pdf, left, right, width, yy, "RINGKASAN DAMPAK", accentR, accentG, accentB, borderR, borderG, borderB)
	yy = pdf.GetY() + 4

	downStr := formatDurationFormal(time.Duration(rep.Summary.DownSeconds) * time.Second)
	unkStr := formatDurationFormal(time.Duration(rep.Summary.UnknownSeconds) * time.Second)
	winStr := formatDurationFormal(rep.End.Sub(rep.Incident.StartedAt))
	pctStr := "—"
	if rep.Summary.DowntimePct != nil {
		pctStr = formatPct(*rep.Summary.DowntimePct)
	}
	// A quiet stat strip on one baseline: label above, value below, separated by
	// hairlines. No filled boxes, so it reads as a document table, not widgets.
	stats := []struct{ label, value, sub string }{
		{"Durasi Jendela", winStr, "rentang insiden"},
		{"Total Downtime", downStr, pctStr + " dari waktu teramati"},
		{"Tidak Teramati", unkStr, "celah data sampling"},
	}
	colGap := 8.0
	colW2 := (width - 2*colGap) / 3
	statTop := pdf.GetY() + 5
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
		pdf.CellFormat(colW2, 4, strings.ToUpper(safeText(pdf, c.label)), "", 2, "L", false, 0, "")
		pdf.SetXY(x, statTop+4.5)
		pdf.SetFont("Helvetica", "B", 16)
		pdf.SetTextColor(navyR, navyG, navyB)
		pdf.CellFormat(colW2, 8, safeText(pdf, c.value), "", 2, "L", false, 0, "")
		pdf.SetXY(x, statTop+13)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(colW2, 4, safeText(pdf, c.sub), "", 0, "L", false, 0, "")
	}
	statBottom := statTop + 17
	yy = statBottom + 9

	// --- Section: RFO note ---
	sectionHead(pdf, left, right, width, yy, "REASON FOR OUTAGE", accentR, accentG, accentB, borderR, borderG, borderB)
	yy = pdf.GetY() + 4

	// A plain bordered note panel: no rounded fill or side bar, just a hairline
	// box so the operator's text reads as content, not a callout.
	rfo := safeText(pdf, rep.Incident.RFO)
	pdf.SetFont("Helvetica", "", 11)
	lines := pdf.SplitLines([]byte(rfo), width-10)
	boxH := float64(len(lines))*6.2 + 7
	if boxH < 16 {
		boxH = 16
	}
	pdf.SetDrawColor(borderR, borderG, borderB)
	pdf.SetLineWidth(0.2)
	pdf.Rect(left, yy, width, boxH, "D")
	pdf.SetXY(left+5, yy+3.5)
	pdf.SetTextColor(navyR, navyG, navyB)
	pdf.MultiCell(width-10, 6.2, rfo, "", "L", false)
	yy += boxH + 9

	// --- Section: team actions, oldest first, each optionally with its photo ---
	if len(rep.Actions) > 0 {
		sectionHead(pdf, left, right, width, yy, "TINDAKAN TIM", accentR, accentG, accentB, borderR, borderG, borderB)
		yy = pdf.GetY() + 4

		for i, act := range rep.Actions {
			name := "-"
			if act.DoneByName != nil && *act.DoneByName != "" {
				name = *act.DoneByName
			}

			pdf.SetXY(left, yy)
			pdf.SetFont("Helvetica", "", 10.5)
			pdf.SetTextColor(navyR, navyG, navyB)
			pdf.MultiCell(width, 5.2, safeText(pdf, fmt.Sprintf("%d. %s", i+1, act.Action)), "", "L", false)
			yy = pdf.GetY()

			pdf.SetXY(left, yy)
			pdf.SetFont("Helvetica", "", 7.5)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.CellFormat(width, 4, safeText(pdf, "- "+name+" , "+formatIDTime(act.CreatedAt.In(rep.Loc))), "", 2, "L", false, 0, "")
			yy = pdf.GetY() + 2

			_, hasPhoto := rep.Photos[act.ID]
			if act.PhotoKey != nil && !hasPhoto {
				// The action carries a photo but its bytes failed to load, so
				// say so instead of leaving a silent gap in the narrative.
				pdf.SetXY(left, yy)
				pdf.SetFont("Helvetica", "I", 7.5)
				pdf.SetTextColor(greyR, greyG, greyB)
				pdf.CellFormat(width, 4, safeText(pdf, "(foto tidak dapat dimuat)"), "", 2, "L", false, 0, "")
				yy = pdf.GetY() + 2
			}
			if hasPhoto {
				data := rep.Photos[act.ID]
				opts := gofpdf.ImageOptions{ImageType: "jpg"}
				info := pdf.RegisterImageOptionsReader(act.ID, opts, bytes.NewReader(data))
				// Keep ~40mm of room before starting a photo; a taller image
				// would straddle the footer otherwise.
				w := 60.0
				h := w * float64(info.Height()) / float64(info.Width())
				if pdf.GetY()+h > 277 {
					pdf.AddPage()
				}
				pdf.Image(act.ID, left, pdf.GetY(), w, h, false, "jpg", 0, "")
				yy = pdf.GetY() + h + 3
			} else {
				yy += 1
			}
		}
		yy += 6
	}

	// --- Disclaimer ---
	pdf.SetFont("Helvetica", "I", 8)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.SetXY(left, yy)
	pdf.MultiCell(width, 4,
		safeText(pdf, "Downtime dihitung dari sampel ketersediaan di dalam jendela insiden. "+
			"Waktu tanpa sampel dilaporkan sebagai tidak teramati, bukan downtime."),
		"", "L", false)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// sectionHead draws an uppercase accent label with a hairline rule beneath it,
// then leaves the cursor at the start of the rule's next line.
func sectionHead(pdf *gofpdf.Fpdf, left, right, width, y float64, label string, ar, ag, ab, br, bg, bb int) {
	pdf.SetXY(left, y)
	pdf.SetFont("Helvetica", "B", 8)
	pdf.SetTextColor(ar, ag, ab)
	pdf.CellFormat(width, 5, safeText(pdf, label), "", 2, "L", false, 0, "")
	pdf.SetDrawColor(br, bg, bb)
	pdf.SetLineWidth(0.2)
	pdf.Line(left, pdf.GetY(), right, pdf.GetY())
}

// formatIDTime renders a local timestamp with the Indonesian long month and a
// GMT offset label, e.g. "3 Desember 2026, 01:56 GMT+8". A fixed-offset zone has
// no name, so Format("MST") would print "+08"; derive "GMT±N" instead.
func formatIDTime(t time.Time) string {
	months := [...]string{"Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"}
	return fmt.Sprintf("%d %s %d, %02d:%02d %s",
		t.Day(), months[int(t.Month())-1], t.Year(), t.Hour(), t.Minute(), gmtLabel(t))
}

// gmtLabel returns "GMT", "GMT+7", or "GMT+5:30" from the timestamp's offset.
func gmtLabel(t time.Time) string {
	_, offset := t.Zone()
	if offset == 0 {
		return "GMT"
	}
	sign := "+"
	if offset < 0 {
		sign = "-"
		offset = -offset
	}
	hours := offset / 3600
	minutes := (offset % 3600) / 60
	if minutes == 0 {
		return fmt.Sprintf("GMT%s%d", sign, hours)
	}
	return fmt.Sprintf("GMT%s%d:%02d", sign, hours, minutes)
}

// formatDurationFormal spells a duration out in formal Indonesian prose, e.g.
// "8 menit 8 detik" or "2 jam 5 menit", and "tidak terukur" when zero.
func formatDurationFormal(d time.Duration) string {
	if d < 0 {
		d = 0
	}
	total := int64(d / time.Second)
	if total == 0 {
		return "0 detik"
	}
	days := total / 86400
	hours := (total % 86400) / 3600
	minutes := (total % 3600) / 60
	secs := total % 60
	parts := make([]string, 0, 4)
	if days > 0 {
		parts = append(parts, strconv.FormatInt(days, 10)+" hari")
	}
	if hours > 0 {
		parts = append(parts, strconv.FormatInt(hours, 10)+" jam")
	}
	if minutes > 0 {
		parts = append(parts, strconv.FormatInt(minutes, 10)+" menit")
	}
	if days == 0 && hours == 0 && secs > 0 {
		parts = append(parts, strconv.FormatInt(secs, 10)+" detik")
	}
	return strings.Join(parts, " ")
}

// safeText translates UTF-8 to the core font's Windows-1252 encoding. gofpdf's
// built-in fonts expect already-encoded bytes, so every string passed to a cell
// must go through here once; unsupported runes degrade to '?' instead of
// corrupting the run.
func safeText(pdf *gofpdf.Fpdf, s string) string {
	return pdf.UnicodeTranslatorFromDescriptor("")(s)
}

// pdfFilename dates the file by the zone the report prints in, so a late-evening
// incident does not land in a file named after yesterday.
func pdfFilename(target string, start time.Time, loc *time.Location) string {
	return "rfo-" + slugName(target) + "-" + start.In(loc).Format("20060102") + ".pdf"
}

// formatDuration mirrors the UI's wording so the PDF reads the same as the
// on-screen breakdown: "1 hari 2 jam 3 mnt 4 dtk", "0 dtk" when empty.
func formatDuration(d time.Duration) string {
	if d < 0 {
		d = 0
	}
	total := int64(d / time.Second)
	if total == 0 {
		return "0 dtk"
	}
	days := total / 86400
	hours := (total % 86400) / 3600
	minutes := (total % 3600) / 60
	secs := total % 60
	parts := make([]string, 0, 4)
	if days > 0 {
		parts = append(parts, strconv.FormatInt(days, 10)+" hari")
	}
	if hours > 0 {
		parts = append(parts, strconv.FormatInt(hours, 10)+" jam")
	}
	if minutes > 0 {
		parts = append(parts, strconv.FormatInt(minutes, 10)+" mnt")
	}
	if days == 0 && hours == 0 && secs > 0 {
		parts = append(parts, strconv.FormatInt(secs, 10)+" dtk")
	}
	return strings.Join(parts, " ")
}

func formatPct(v float64) string {
	return fmt.Sprintf("%.2f%%", v)
}

func targetHostString(t models.Target) string {
	var cfg struct {
		Host string `json:"host"`
	}
	if len(t.Config) > 0 {
		_ = json.Unmarshal(t.Config, &cfg)
	}
	return cfg.Host
}
