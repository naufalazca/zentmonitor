package controllers

import (
	"net/http"
	"strconv"
	"time"

	"zentmonitor/models"
)

func (s *Server) queryMetrics(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := models.MetricFilter{
		TargetID:    q.Get("target_id"),
		Metric:      q.Get("metric"),
		CorporateID: corporateScope(r),
	}
	// A range query must name a target (or come scoped by corporate). Without
	// either, buildMetricsQuery drops the target predicate and the plan scans
	// every series in the window: measured 8.9s and 113 MB of JSON for a 24h
	// request across 9 targets. No UI caller does this, so refuse it instead of
	// leaving a loaded gun in the API.
	if f.TargetID == "" && f.CorporateID == "" {
		writeError(w, http.StatusBadRequest, "target_id is required")
		return
	}
	var err error
	if f.From, err = parseTime(q.Get("from")); err != nil {
		writeError(w, http.StatusBadRequest, "invalid from")
		return
	}
	if f.To, err = parseTime(q.Get("to")); err != nil {
		writeError(w, http.StatusBadRequest, "invalid to")
		return
	}
	if l := q.Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid limit")
			return
		}
		f.Limit = n
	}
	switch b := q.Get("bucket_seconds"); b {
	case "", "60":
		f.BucketSeconds = 60
	case "300":
		f.BucketSeconds = 300
	case "600":
		f.BucketSeconds = 600
	default:
		writeError(w, http.StatusBadRequest, "invalid bucket_seconds")
		return
	}
	list, err := s.Metrics.Query(r.Context(), f)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	stats, err := s.Metrics.Stats(r.Context(), f)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	w.Header().Set("X-Effective-Bucket-Seconds", strconv.FormatInt(f.EffectiveBucketSeconds(), 10))
	writeJSON(w, http.StatusOK, map[string]any{
		"points": list,
		"stats":  stats,
	})
}

func (s *Server) availableMetrics(w http.ResponseWriter, r *http.Request) {
	targetID := r.URL.Query().Get("target_id")
	if targetID == "" {
		writeError(w, http.StatusBadRequest, "target_id is required")
		return
	}
	list, err := s.Metrics.Available(r.Context(), targetID, corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// availabilityMetrics returns per-device uptime for one UTC day. `date` is
// YYYY-MM-DD (default: today UTC); the window is [date, date+1d).
func (s *Server) availabilityMetrics(w http.ResponseWriter, r *http.Request) {
	date := r.URL.Query().Get("date")
	from, to, err := dayRange(date, time.Now().UTC())
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid date")
		return
	}
	list, err := s.Metrics.Availability(r.Context(), corporateScope(r), from, to)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// dayRange parses an optional YYYY-MM-DD date into its UTC [start, next-day)
// window. Empty means "today" (the date part of now). A date is parsed as a
// calendar day, not an instant, so it is NOT parseTime (RFC3339).
func dayRange(date string, now time.Time) (time.Time, time.Time, error) {
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	if date != "" {
		d, err := time.Parse("2006-01-02", date)
		if err != nil {
			return time.Time{}, time.Time{}, err
		}
		start = d.UTC()
	}
	return start, start.AddDate(0, 0, 1), nil
}

func (s *Server) latestMetrics(w http.ResponseWriter, r *http.Request) {
	list, err := s.Metrics.Latest(r.Context(), r.URL.Query().Get("target_id"), corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func parseTime(v string) (time.Time, error) {
	if v == "" {
		return time.Time{}, nil
	}
	return time.Parse(time.RFC3339, v)
}
