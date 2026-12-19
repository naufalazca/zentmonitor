package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"sort"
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
	startForFile := inc.StartedAt
	ongoing := inc.EndedAt == nil
	if !ongoing {
		end = inc.EndedAt.UTC()
	}
	if !end.After(inc.StartedAt) {
		end = inc.StartedAt.Add(time.Second)
	}

	actions := []models.IncidentAction{}
	photos := map[string][]byte{}
	embedded := 0
	var entries []pdfEntry
	var actionLabels map[string]string
	var report models.TargetAvailability

	// Grouped report: the incidents page sends the availability range it folded
	// the card from, so the PDF covers every down span in that card rather than
	// whichever recorded incident happened to carry the primary id.
	q := r.URL.Query()
	if fromStr, toStr := q.Get("from"), q.Get("to"); fromStr != "" && toStr != "" {
		from, ferr := time.Parse(time.RFC3339, fromStr)
		to, terr := time.Parse(time.RFC3339, toStr)
		if ferr == nil && terr == nil && to.After(from) {
			full, err := s.Metrics.Availability(r.Context(), scope, from, to, loc)
			if err != nil {
				writeServiceError(w, err)
				return
			}
			var avail models.TargetAvailability
			for _, dev := range full.Devices {
				if dev.TargetID == target.ID {
					avail = dev
					break
				}
			}
			var segs []models.AvailabilitySegment
			for _, seg := range avail.Segments {
				if seg.Status == "down" {
					segs = append(segs, seg)
				}
			}
			if len(segs) > 1 {
				sort.Slice(segs, func(i, j int) bool {
					return segs[i].Start.Before(segs[j].Start)
				})
				actionLabels = map[string]string{}
				for idx, seg := range segs {
					entry := pdfEntry{
						Ongoing:     seg.Ongoing,
						RFO:         seg.RFO,
						DownSeconds: seg.DurationSeconds,
						End:         seg.End.UTC(),
					}
					if seg.Ongoing {
						entry.End = now
					}
					if !entry.End.After(seg.Start) {
						entry.End = seg.Start.Add(time.Second)
					}
					if seg.IncidentID != nil {
						inci, err := s.Incidents.Get(r.Context(), *seg.IncidentID)
						if err != nil && !errors.Is(err, models.ErrNotFound) {
							writeServiceError(w, err)
							return
						}
						if err == nil && inci.TargetID == target.ID {
							entry.Incident = inci
							if strings.TrimSpace(inci.RFO) != "" {
								entry.RFO = inci.RFO
							}
							acts, err := s.Incidents.ListActions(r.Context(), inci.ID, scope)
							if err != nil && !errors.Is(err, models.ErrNotFound) {
								writeServiceError(w, err)
								return
							}
							entry.Actions = acts
							for _, act := range acts {
								actionLabels[act.ID] = fmt.Sprintf("Insiden %d", idx+1)
								actions = append(actions, act)
								if !s.Storage.Enabled() || act.PhotoKey == nil {
									continue
								}
								if embedded >= 12 {
									log.Printf("incident pdf: photo cap reached, skipping embed for action %s", act.ID)
									continue
								}
								data, _, err := s.Incidents.ActionPhoto(r.Context(), inci.ID, act.ID, scope, s.Storage)
								if err != nil {
									continue
								}
								photos[act.ID] = data
								embedded++
							}
						}
					}
					if entry.Incident.ID == "" {
						entry.Incident = models.Incident{
							TargetID:  target.ID,
							StartedAt: seg.Start.UTC(),
							RFO:       entry.RFO,
						}
						if !seg.Ongoing {
							e := entry.End
							entry.Incident.EndedAt = &e
						}
					}
					entries = append(entries, entry)
				}
				if len(entries) > 1 {
					var total int64
					ongoing = false
					startForFile = entries[0].Incident.StartedAt
					end = entries[0].End
					for _, entry := range entries {
						total += entry.DownSeconds
						if entry.Ongoing {
							ongoing = true
						}
						if entry.Incident.StartedAt.Before(startForFile) {
							startForFile = entry.Incident.StartedAt
						}
						if entry.End.After(end) {
							end = entry.End
						}
					}
					if ongoing {
						end = now
					}
					report.AvailabilitySummary.DownSeconds = total
				} else {
					entries = nil
					actionLabels = nil
					actions = []models.IncidentAction{}
					photos = map[string][]byte{}
					embedded = 0
				}
			}
		}
	}

	if len(entries) == 0 {
		report, err = s.Metrics.AvailabilityAt(r.Context(), scope, target.ID, inc.StartedAt, end)
		if err != nil {
			writeServiceError(w, err)
			return
		}
		// A missing action log is not a report failure; anything else aborts the
		// render so the operator does not ship a partially filled document.
		actions, err = s.Incidents.ListActions(r.Context(), inc.ID, scope)
		if err != nil && !errors.Is(err, models.ErrNotFound) {
			writeServiceError(w, err)
			return
		}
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
	}

	pdf, err := buildIncidentPDF(pdfReport{
		Company:      s.CompanyName,
		LogoPath:     s.CompanyLogoPath,
		Incident:     inc,
		Target:       target,
		Ongoing:      ongoing,
		Now:          now,
		End:          end,
		Loc:          loc,
		Summary:      report,
		Actions:      actions,
		Photos:       photos,
		Entries:      entries,
		ActionLabels: actionLabels,
		Ctx:          r.Context(),
		vendorName: func(ctx context.Context, id string) (string, error) {
			v, err := s.Vendors.Get(ctx, id)
			if err != nil {
				return "", err
			}
			return v.Name, nil
		},
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}

	filename := pdfFilename(target.Name, startForFile, loc)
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
	// Entries is set for a grouped report (the incidents page folds every down
	// span for one device into a single card); empty means the single-incident
	// layout. ActionLabels tags each flattened action with its incident number.
	Entries      []pdfEntry
	ActionLabels map[string]string
	// Ctx bounds helper lookups during render; nil falls back to Background.
	Ctx context.Context
	// vendorName resolves the SoF vendor at render time; nil in tests.
	vendorName func(context.Context, string) (string, error)
}

// pdfEntry is one down span in a grouped report, already carrying its measured
// downtime so the layout never recomputes totals from display strings.
type pdfEntry struct {
	Incident    models.Incident
	Ongoing     bool
	End         time.Time
	RFO         string
	Actions     []models.IncidentAction
	DownSeconds int64
}

// VendorName looks up the incident's SoF vendor. A missing vendor or no
// resolver degrades to an empty name, never an error page.
func (rep pdfReport) VendorName(ctx context.Context, id string) (string, error) {
	if rep.vendorName == nil {
		return "", nil
	}
	return rep.vendorName(ctx, id)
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

// buildIncidentPDF lays out a minimalist RFO report: document kicker, device
// title with a single status chip, a hairline detail grid, impact figures on
// one baseline, the RFO narrative as unboxed pull text, and a numbered action
// log whose photos sit in fixed frames. Ink-on-white throughout — the status
// chip is the only color in the document. Text falls back to ASCII-safe if the
// core font cannot encode a rune (gofpdf's built-in fonts are Latin-1 only).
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

	// Ink-on-white palette: near-black text, mid-grey labels, hairline rules.
	inkR, inkG, inkB := 24, 24, 27
	greyR, greyG, greyB := 113, 113, 122
	faintR, faintG, faintB := 228, 228, 231

	pdf.SetFooterFunc(func() {
		pdf.SetY(-16)
		pdf.SetDrawColor(faintR, faintG, faintB)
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
	grouped := len(rep.Entries) > 1

	// --- Brand header: logo + publisher name ---
	headerBottom := pdfBrandHeader(pdf, rep.Company, "Laporan Gangguan - Reason For Outage", rep.LogoPath)

	yy := headerBottom + 10

	// --- Kicker, then title with the status chip on the same baseline ---
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "", 8.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 4, safeText(pdf, "LAPORAN GANGGUAN / REASON FOR OUTAGE"), "", 2, "L", false, 0, "")

	yy += 8
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "B", 21)
	pdf.SetTextColor(inkR, inkG, inkB)
	pdf.CellFormat(width-42, 10, safeText(pdf, rep.Target.Name), "", 0, "L", false, 0, "")

	chipR, chipG, chipB := 180, 83, 9
	chipBgR, chipBgG, chipBgB := 254, 243, 199
	chip := "Berlangsung"
	if !rep.Ongoing {
		chip = "Selesai"
		chipR, chipG, chipB = 21, 128, 61
		chipBgR, chipBgG, chipBgB = 220, 252, 231
	}
	pdf.SetFont("Helvetica", "B", 8.5)
	cw := pdf.GetStringWidth(safeText(pdf, chip)) + 9
	cx := right - cw
	cy := yy + 2.4
	pdf.SetFillColor(chipBgR, chipBgG, chipBgB)
	pdf.RoundedRect(cx, cy, cw, 6.5, 3.25, "1234", "F")
	pdf.SetXY(cx, cy)
	pdf.SetTextColor(chipR, chipG, chipB)
	pdf.CellFormat(cw, 6.5, safeText(pdf, chip), "", 0, "C", false, 0, "")

	// Host line: the identifier a technician needs when standing at the device.
	yy += 11
	host := targetHostString(rep.Target)
	if host == "" {
		host = rep.Target.Name
	}
	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "", 10)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 5, safeText(pdf, host), "", 2, "L", false, 0, "")

	// The single strong rule of the document closes the masthead.
	yy += 8
	pdf.SetDrawColor(inkR, inkG, inkB)
	pdf.SetLineWidth(0.6)
	pdf.Line(left, yy, right, yy)
	pdf.SetLineWidth(0.2)

	// --- Detail grid: label-over-value pairs, two columns, hairline rows ---
	yy += 5
	sectionHead(pdf, left, right, width, yy, "DETAIL INSIDEN", inkR, inkG, inkB, faintR, faintG, faintB)
	yy = pdf.GetY() + 4

	colW := (width - 14) / 2
	rightX := left + colW + 14
	field := func(x, fy float64, label, value string) float64 {
		pdf.SetXY(x, fy)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(greyR, greyG, greyB)
		pdf.CellFormat(colW, 3.8, safeText(pdf, label), "", 2, "L", false, 0, "")
		pdf.SetXY(x, fy+4.4)
		pdf.SetFont("Helvetica", "", 10.5)
		pdf.SetTextColor(inkR, inkG, inkB)
		pdf.MultiCell(colW, 5.2, safeText(pdf, value), "", "L", false)
		return pdf.GetY()
	}
	// row draws its hairline first, then lays the pair of fields on top of it.
	row := func(l1, v1, l2, v2 string) {
		pdf.SetDrawColor(faintR, faintG, faintB)
		pdf.Line(left, yy, right, yy)
		y1 := field(left, yy+2.5, l1, v1)
		y2 := y1
		if l2 != "" {
			y2 = field(rightX, yy+2.5, l2, v2)
		}
		if y2 > y1 {
			yy = y2
		} else {
			yy = y1
		}
		yy += 3
	}

	endLabel := formatIDTime(rep.End.In(rep.Loc))
	if rep.Ongoing {
		endLabel = "Masih berlangsung (per " + formatIDTime(rep.Now.In(rep.Loc)) + ")"
	}

	if grouped {
		first := rep.Entries[0]
		row("Jumlah Insiden", fmt.Sprintf("%d", len(rep.Entries)), "Device", rep.Target.Name)
		row("Waktu Mulai", formatIDTime(first.Incident.StartedAt.In(rep.Loc)), "Waktu Selesai", endLabel)
	} else {
		row("ID Insiden", rep.Incident.ID, "Device", rep.Target.Name)
		row("Waktu Mulai", formatIDTime(rep.Incident.StartedAt.In(rep.Loc)), "Waktu Selesai", endLabel)
		// Segment of Fault: rendered only when recorded, so older reports keep
		// their two-column rhythm.
		if rep.Incident.SoF != nil && *rep.Incident.SoF != "" {
			row("Segment of Fault", rep.soFLabel(rep.Incident), "", "")
		}
	}
	pdf.SetDrawColor(faintR, faintG, faintB)
	pdf.Line(left, yy, right, yy)
	yy += 6

	// --- Impact: the one figure an operator is asked about, total downtime ---
	sectionHead(pdf, left, right, width, yy, "DAMPAK", inkR, inkG, inkB, faintR, faintG, faintB)
	yy = pdf.GetY() + 5

	pdf.SetXY(left, yy)
	pdf.SetFont("Helvetica", "", 7.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.CellFormat(width, 4, safeText(pdf, "Total Downtime"), "", 2, "L", false, 0, "")
	pdf.SetXY(left, yy+4.5)
	pdf.SetFont("Helvetica", "B", 15)
	pdf.SetTextColor(inkR, inkG, inkB)
	pdf.CellFormat(width, 8, safeText(pdf, formatDurationFormal(time.Duration(rep.Summary.DownSeconds)*time.Second)), "", 2, "L", false, 0, "")
	yy += 20

	// --- RFO narrative: for a grouped report, a table of every span followed
	// by each incident's RFO; otherwise the single incident's text as before.
	if grouped {
		sectionHead(pdf, left, right, width, yy, "RINGKASAN INSIDEN", inkR, inkG, inkB, faintR, faintG, faintB)
		yy = pdf.GetY() + 4
		cols := []struct {
			label string
			w     float64
		}{
			{"No", 7}, {"Mulai", 40}, {"Selesai", 40}, {"Durasi", 24}, {"SoF", 37}, {"Tindakan", 30},
		}
		drawSummaryHead := func() {
			x := left
			pdf.SetFont("Helvetica", "B", 7.5)
			pdf.SetTextColor(greyR, greyG, greyB)
			for _, c := range cols {
				pdf.SetXY(x, yy)
				pdf.CellFormat(c.w-2, 4.5, safeText(pdf, c.label), "", 0, "L", false, 0, "")
				x += c.w
			}
			yy += 5.5
			pdf.SetDrawColor(faintR, faintG, faintB)
			pdf.Line(left, yy, right, yy)
			yy += 2.5
		}
		drawSummaryHead()
		for i, entry := range rep.Entries {
			sof := rep.soFLabel(entry.Incident)
			endTxt := formatCompactTime(entry.End.In(rep.Loc))
			if entry.Ongoing {
				endTxt = "berlangsung"
			}
			vals := []string{
				fmt.Sprintf("%d", i+1),
				formatCompactTime(entry.Incident.StartedAt.In(rep.Loc)),
				endTxt,
				formatDuration(time.Duration(entry.DownSeconds) * time.Second),
				sof,
				fmt.Sprintf("%d", len(entry.Actions)),
			}
			maxLines := 1
			for j, c := range cols {
				lines := pdf.SplitLines([]byte(safeText(pdf, vals[j])), c.w-3)
				if len(lines) > maxLines {
					maxLines = len(lines)
				}
			}
			rowH := float64(maxLines)*3.6 + 3.2
			if yy+rowH > 270 {
				pdf.AddPage()
				yy = 20
				drawSummaryHead()
			}
			x := left
			pdf.SetFont("Helvetica", "", 7.5)
			pdf.SetTextColor(inkR, inkG, inkB)
			for j, c := range cols {
				pdf.SetXY(x, yy)
				pdf.MultiCell(c.w-2, 3.6, safeText(pdf, vals[j]), "", "L", false)
				x += c.w
			}
			yy += rowH
			pdf.SetDrawColor(faintR, faintG, faintB)
			pdf.Line(left, yy-1.2, right, yy-1.2)
			yy += 1.5
		}
		yy += 8
		sectionHead(pdf, left, right, width, yy, "REASON FOR OUTAGE", inkR, inkG, inkB, faintR, faintG, faintB)
		yy = pdf.GetY() + 5
		for i, entry := range rep.Entries {
			if yy+7 > 265 {
				pdf.AddPage()
				yy = 20
			}
			label := fmt.Sprintf("Insiden %d · %s - %s", i+1,
				formatCompactTime(entry.Incident.StartedAt.In(rep.Loc)),
				formatCompactTime(entry.End.In(rep.Loc)))
			if entry.Ongoing {
				label = fmt.Sprintf("Insiden %d · %s - berlangsung", i+1,
					formatCompactTime(entry.Incident.StartedAt.In(rep.Loc)))
			}
			pdf.SetFont("Helvetica", "B", 9)
			pdf.SetTextColor(greyR, greyG, greyB)
			pdf.SetXY(left, yy)
			pdf.Cell(width-12, 5, safeText(pdf, label))
			yy += 5.5
			rfo := strings.TrimSpace(entry.RFO)
			if rfo == "" {
				rfo = "Belum ada RFO."
			}
			pdf.SetFont("Helvetica", "", 10.5)
			pdf.SetTextColor(inkR, inkG, inkB)
			for _, ln := range pdf.SplitLines([]byte(safeText(pdf, rfo)), width-12) {
				if yy+6.0 > 265 {
					pdf.AddPage()
					yy = 20
				}
				pdf.SetXY(left, yy)
				pdf.Cell(width-12, 6.0, string(ln))
				yy += 6.0
			}
			yy += 4
		}
		yy += 2
	} else {
		// --- RFO narrative: pull text, deliberately unboxed ---
		sectionHead(pdf, left, right, width, yy, "REASON FOR OUTAGE", inkR, inkG, inkB, faintR, faintG, faintB)
		yy = pdf.GetY() + 5

		pdf.SetFont("Helvetica", "", 11)
		for _, ln := range pdf.SplitLines([]byte(safeText(pdf, rep.Incident.RFO)), width-12) {
			if yy+6.2 > 265 {
				pdf.AddPage()
				yy = 20
			}
			pdf.SetXY(left, yy)
			pdf.Cell(width-12, 6.2, string(ln))
			yy += 6.2
		}
		yy += 5
	}

	// --- Action log: numbered entries, each optionally with its photo ---
	if len(rep.Actions) > 0 {
		drawHead := func() {
			sectionHead(pdf, left, right, width, yy, "TINDAKAN TIM", inkR, inkG, inkB, faintR, faintG, faintB)
			yy = pdf.GetY() + 5
		}
		// The heading needs its first entry beneath it: if the remaining space
		// cannot hold that entry (text + photo), start on a fresh page instead
		// of stranding the heading above blank space.
		headH := 9.0 // heading line + rule + gap
		first := rep.Actions[0]
		need := headH + 12
		if p, ok := rep.Photos[first.ID]; ok {
			_, ph := incidentPhotoSize(pdf, p, first.ID)
			need += ph + 5
		}
		if yy+need > 277 {
			pdf.AddPage()
			yy = 20
		}
		drawHead()

		const indent = 9.0
		colX := left + indent + 1
		colW := width - indent - 1
		for i, act := range rep.Actions {
			_, hasPhoto := rep.Photos[act.ID]
			// Estimate the whole entry's height up front so text and photo
			// land on the same page: an entry stranded above a blank
			// remainder while its photo jumps ahead reads as broken layout.
			textH := float64(len(pdf.SplitLines([]byte(safeText(pdf, act.Action)), colW))) * 5.2
			entryH := textH + 4 + 2.5
			photoW, photoH := 0.0, 0.0
			if hasPhoto {
				photoW, photoH = incidentPhotoSize(pdf, rep.Photos[act.ID], act.ID)
				entryH += photoH + 5
			} else {
				entryH += 6.5 // photo note line
			}
			if yy+entryH > 277 {
				pdf.AddPage()
				yy = 20
				drawHead()
			}

			// Number in the margin, action text in the column.
			pdf.SetXY(left, yy)
			pdf.SetFont("Helvetica", "B", 10.5)
			pdf.SetTextColor(inkR, inkG, inkB)
			pdf.Cell(indent, 5.2, fmt.Sprintf("%d.", i+1))
			pdf.SetX(colX)
			pdf.MultiCell(colW, 5.2, safeText(pdf, act.Action), "", "L", false)
			yy = pdf.GetY()

			pdf.SetX(colX)
			pdf.SetFont("Helvetica", "", 8)
			pdf.SetTextColor(greyR, greyG, greyB)
			stamp := formatIDTime(act.CreatedAt.In(rep.Loc))
			if label := rep.ActionLabels[act.ID]; label != "" {
				stamp = label + " - " + stamp
			}
			pdf.CellFormat(colW, 4, safeText(pdf, stamp), "", 2, "L", false, 0, "")
			yy = pdf.GetY() + 2.5

			switch {
			case hasPhoto && photoW > 0:
				px := colX + (colW-photoW)/2
				pdf.SetDrawColor(faintR, faintG, faintB)
				pdf.SetLineWidth(0.2)
				pdf.Rect(px, yy, photoW, photoH, "D")
				pdf.Image(act.ID, px, yy, photoW, photoH, false, "jpg", 0, "")
				yy += photoH + 5
			case act.PhotoKey == nil:
				// No photo attached: say so plainly instead of leaving the
				// reader guessing whether evidence was dropped.
				pdf.SetXY(colX, yy)
				pdf.SetFont("Helvetica", "I", 7.5)
				pdf.SetTextColor(greyR, greyG, greyB)
				pdf.CellFormat(colW, 4, safeText(pdf, "Tidak ada foto."), "", 2, "L", false, 0, "")
				yy = pdf.GetY() + 2.5
			default:
				// The action carries a photo but its bytes failed to load, so
				// say so instead of leaving a silent gap in the narrative.
				pdf.SetXY(colX, yy)
				pdf.SetFont("Helvetica", "I", 7.5)
				pdf.SetTextColor(greyR, greyG, greyB)
				pdf.CellFormat(colW, 4, safeText(pdf, "Foto tidak dapat dimuat."), "", 2, "L", false, 0, "")
				yy = pdf.GetY() + 2.5
			}
			if !hasPhoto && i < len(rep.Actions)-1 {
				pdf.SetDrawColor(faintR, faintG, faintB)
				pdf.Line(colX, yy, right, yy)
				yy += 4.5
			}
		}
	}

	// --- Disclaimer ---
	pdf.SetFont("Helvetica", "", 7.5)
	pdf.SetTextColor(greyR, greyG, greyB)
	pdf.SetXY(left, yy+4)
	pdf.MultiCell(width, 4,
		safeText(pdf, "Downtime dihitung dari sampel ketersediaan di dalam jendela insiden."),
		"", "L", false)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// incidentPhotoSize registers one photo and returns its placed size: full
// action-column width (168mm), tall screenshots capped at 130mm so a portrait
// capture cannot swallow the page, aspect ratio always preserved. Calling this
// before layout lets an entry keep its text and photo on the same page.
func incidentPhotoSize(pdf *gofpdf.Fpdf, data []byte, name string) (float64, float64) {
	const (
		colW = 168.0
		maxH = 130.0
	)
	info := pdf.RegisterImageOptionsReader(name, gofpdf.ImageOptions{ImageType: "jpg"}, bytes.NewReader(data))
	if info.Width() <= 0 || info.Height() <= 0 {
		return 0, 0
	}
	scale := colW / float64(info.Width())
	w := colW
	h := float64(info.Height()) * scale
	if h > maxH {
		h = maxH
		w = float64(info.Width()) * (maxH / float64(info.Height()))
	}
	return w, h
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
// formatCompactTime renders a short table-friendly timestamp in the report's zone.
func formatCompactTime(t time.Time) string {
	months := [...]string{"Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"}
	return fmt.Sprintf("%d %s %d %02d:%02d", t.Day(), months[t.Month()-1], t.Year(), t.Hour(), t.Minute())
}

// soFLabel resolves Segment of Fault plus its vendor name for display.
func (rep pdfReport) soFLabel(inc models.Incident) string {
	if inc.SoF == nil || *inc.SoF == "" {
		return "-"
	}
	label := map[string]string{
		"kita":      "Kita",
		"vendor":    "Vendor",
		"pelanggan": "Pelanggan",
	}[*inc.SoF]
	if label == "" {
		label = *inc.SoF
	}
	if *inc.SoF == "vendor" && inc.VendorID != nil {
		ctx := rep.Ctx
		if ctx == nil {
			ctx = context.Background()
		}
		if v, err := rep.VendorName(ctx, *inc.VendorID); err == nil && v != "" {
			label += " - " + v
		}
	}
	return label
}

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

func targetHostString(t models.Target) string {
	var cfg struct {
		Host string `json:"host"`
	}
	if len(t.Config) > 0 {
		_ = json.Unmarshal(t.Config, &cfg)
	}
	return cfg.Host
}
