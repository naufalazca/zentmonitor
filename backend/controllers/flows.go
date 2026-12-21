package controllers

import (
	"net/http"
	"strconv"

	"zentmonitor/models"
)

// flowASUsage returns traffic volume per destination AS in a window. Any
// authenticated role may read it; client scope is applied in the query via the
// exporter's target corporate.
func (s *Server) flowASUsage(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := models.FlowFilter{
		CorporateID: corporateScope(r),
		TargetID:    q.Get("target_id"),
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
	list, summary, err := s.Flows.ASUsage(r.Context(), f)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rows": list, "summary": summary})
}

// flowASIPUsage returns the busiest remote IPs inside one AS, for the modal
// opened from an AS row.
func (s *Server) flowASIPUsage(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := models.FlowFilter{
		CorporateID: corporateScope(r),
		TargetID:    q.Get("target_id"),
		ASN:         q.Get("asn"),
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
	list, err := s.Flows.ASIPUsage(r.Context(), f)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rows": list})
}

// flowTargets returns target IDs that recently exported flows, so the UI can
// list only devices with NetFlow data.
func (s *Server) flowTargets(w http.ResponseWriter, r *http.Request) {
	list, err := s.Flows.ActiveTargetIDs(r.Context(), corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"target_ids": list})
}
