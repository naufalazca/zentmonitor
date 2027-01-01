package controllers

import (
	"net/http"
	"strings"

	"github.com/google/uuid"

	"zentmonitor/models"
	"zentmonitor/services/pdf"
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

	// Peak/P95 come from the raw samples (same population as the chart card's
	// Min/Max); the plotted points are bucket-last samples and under-read the
	// true peak. Avg still comes from the time-weighted points.
	extremes, err := s.Metrics.TrafficPeakP95(r.Context(), filter, interfaces)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	loc := pdf.DisplayLocation(q.Get("tz"))
	series := pdf.BuildSeries(points, interfaces)
	for i := range series {
		if e, ok := extremes["ifInOctets|"+series[i].IfIndex]; ok {
			series[i].DownloadExtremes = &pdf.TrafficExtremes{Peak: e.Peak, P95: e.P95}
		}
		if e, ok := extremes["ifOutOctets|"+series[i].IfIndex]; ok {
			series[i].UploadExtremes = &pdf.TrafficExtremes{Peak: e.Peak, P95: e.P95}
		}
	}
	report, err := pdf.BuildTraffic(pdf.TrafficReport{
		Company:  s.CompanyName,
		LogoPath: s.CompanyLogoPath,
		Target:   target,
		From:     from,
		To:       to,
		Loc:      loc,
		Usage:    usage,
		Series:   series,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}

	filename := pdf.TrafficFilename(target, usage, from, loc)
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(report)
}
