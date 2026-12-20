package controllers

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"zentmonitor/models"
	"zentmonitor/services/pdf"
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

	loc := pdf.DisplayLocation(r.URL.Query().Get("tz"))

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
	var entries []pdf.Entry
	var actionLabels map[string]string
	var report models.TargetAvailability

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
					entry := pdf.Entry{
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

	rep := pdf.Report{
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
		VendorResolver: func(ctx context.Context, id string) (string, error) {
			v, err := s.Vendors.Get(ctx, id)
			if err != nil {
				return "", err
			}
			return v.Name, nil
		},
	}
	pdfBytes, err := pdf.BuildIncident(rep)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	filename := pdf.Filename(target.Name, startForFile, loc)
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pdfBytes)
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
