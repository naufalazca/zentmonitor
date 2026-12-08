package controllers

import (
	"net/http"
	"strconv"

	"github.com/google/uuid"

	"zentmonitor/models"
)

// listProblems returns one page of the problem-only log. Manager/superadmin
// only (route-level RequireRole), so no corporate scoping applies.
func (s *Server) listProblems(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := models.ProblemFilter{
		Source:   q.Get("source"),
		Severity: q.Get("severity"),
		Status:   q.Get("status"),
		TargetID: q.Get("target_id"),
	}
	if raw := q.Get("from"); raw != "" {
		t, err := parseTime(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid from")
			return
		}
		t = t.UTC()
		f.From = &t
	}
	if raw := q.Get("to"); raw != "" {
		t, err := parseTime(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid to")
			return
		}
		t = t.UTC()
		f.To = &t
	}
	if f.TargetID != "" {
		if _, err := uuid.Parse(f.TargetID); err != nil {
			writeError(w, http.StatusBadRequest, "invalid target_id")
			return
		}
	}
	if raw := q.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid limit")
			return
		}
		f.Limit = n
	}
	if raw := q.Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid offset")
			return
		}
		f.Offset = n
	}

	page, err := s.Problems.List(r.Context(), f)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":       page.Items,
		"total":       page.Total,
		"limit":       limitOrDefault(f.Limit),
		"offset":      f.Offset,
		"open_poller": page.OpenPoller,
		"open_app":    page.OpenApp,
	})
}

func limitOrDefault(n int) int {
	if n <= 0 || n > 100 {
		return 25
	}
	return n
}
