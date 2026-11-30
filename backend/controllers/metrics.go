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
	w.Header().Set("X-Effective-Bucket-Seconds", strconv.FormatInt(f.EffectiveBucketSeconds(), 10))
	writeJSON(w, http.StatusOK, list)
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
