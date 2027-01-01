package controllers

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"zentmonitor/models"
	"zentmonitor/services/pdf"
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
	// The allowed set starts at 300s: graphs are served only at 5-minute
	// resolution or coarser. The hourly layer can only answer bucket widths
	// that divide an hour, so a long range needs 3600/7200/10800 to be
	// requestable at all. Anything else stays a 400 rather than being silently
	// clamped, because a client that asks for 60s and gets 300s is being lied
	// to about its own request.
	if b := q.Get("bucket_seconds"); b != "" {
		n, err := strconv.Atoi(b)
		if err != nil || n <= 0 {
			writeError(w, http.StatusBadRequest, "invalid bucket_seconds")
			return
		}
		switch n {
		case 300, 600, 3600, 7200, 10800:
			f.BucketSeconds = n
		default:
			writeError(w, http.StatusBadRequest, "invalid bucket_seconds")
			return
		}
	} else {
		f.BucketSeconds = 300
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
	// Avg is "the line's mean over time", not the mean of samples: the SQL
	// avg(v) stays as fallback, but a gap or a cadence change would otherwise
	// weigh one sample as much as a four-hour interval (see
	// models.TimeWeightedAverages).
	from, _ := f.Window()
	models.TimeWeightedAverages(list, stats, from)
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

// availabilityRange is the maximum span the availability endpoint accepts.
// The UI asks for the current calendar month: a 31-day month runs 1st 00:00
// through the 31st 23:59, and a DST fall-back adds a real hour on top of that.
// Longer spans would scan more raw icmp.up rows than the ranges this UI offers.
const availabilityRange = 32 * 24 * time.Hour

// availabilityMetrics returns a downtime breakdown over [from,to). Both bounds
// are browser-local ISO-8601 timestamps with offset; they are normalized to UTC
// here so the rest of the pipeline works in one timezone (DST days included).
func (s *Server) availabilityMetrics(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, to, err := parseAvailabilityRange(q.Get("from"), q.Get("to"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// The future has not happened yet, so it must not be reported as unknown.
	// Clamp the upper bound to now; a partial "today" then shows only elapsed
	// time instead of counting the rest of the day as a collection gap.
	to = clampToNow(to, time.Now().UTC())
	if !to.After(from) {
		writeError(w, http.StatusBadRequest, "range has not started yet")
		return
	}
	report, err := s.Metrics.Availability(r.Context(), corporateScope(r), from, to, pdf.DisplayLocation(q.Get("tz")))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// clampToNow caps an upper bound at now so a range that reaches into the future
// is measured only up to the present. Future time is "not yet observed", not a
// collection gap, and must not inflate unknown duration or depress coverage.
func clampToNow(to, now time.Time) time.Time {
	if to.After(now) {
		return now
	}
	return to
}

// parseAvailabilityRange validates the browser-local ISO-8601 bounds and returns
// them normalized to UTC. Errors are written straight to the client as 400s.
func parseAvailabilityRange(rawFrom, rawTo string) (time.Time, time.Time, error) {
	from, err := parseTime(rawFrom)
	if err != nil || from.IsZero() {
		return time.Time{}, time.Time{}, errors.New("invalid from")
	}
	to, err := parseTime(rawTo)
	if err != nil || to.IsZero() {
		return time.Time{}, time.Time{}, errors.New("invalid to")
	}
	from, to = from.UTC(), to.UTC()
	if !to.After(from) {
		return time.Time{}, time.Time{}, errors.New("to must be after from")
	}
	if to.Sub(from) > availabilityRange {
		return time.Time{}, time.Time{}, errors.New("range exceeds 32 days")
	}
	return from, to, nil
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
