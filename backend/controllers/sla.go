package controllers

import (
	"net/http"
	"time"

	"zentmonitor/services/pdf"
)

// slaReport answers GET /api/sla: per-device SLA verdicts over [from,to),
// derived from the same downtime segments as /api/metrics/availability plus the
// active SoF policy. Manager/superadmin only (same audience as incidents).
func (s *Server) slaReport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, to, err := parseAvailabilityRange(q.Get("from"), q.Get("to"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	to = clampToNow(to, time.Now().UTC())
	if !to.After(from) {
		writeError(w, http.StatusBadRequest, "range has not started yet")
		return
	}
	report, err := s.Metrics.SLA(r.Context(), corporateScope(r), from, to, pdf.DisplayLocation(q.Get("tz")))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}
