package controllers

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"zentmonitor/models"
)

type incidentRequest struct {
	TargetID  string     `json:"target_id"`
	StartedAt time.Time  `json:"started_at"`
	EndedAt   *time.Time `json:"ended_at"`
	RFO       string     `json:"rfo"`
	SoF       string     `json:"sof"`
	VendorID  *string    `json:"vendor_id"`
}

func (s *Server) listIncidents(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, to, err := parseAvailabilityRange(q.Get("from"), q.Get("to"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	list, err := s.Incidents.List(r.Context(), corporateScope(r), from, to)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createIncident(w http.ResponseWriter, r *http.Request) {
	var req incidentRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	in := models.IncidentInput{
		TargetID:  req.TargetID,
		StartedAt: req.StartedAt,
		EndedAt:   req.EndedAt,
		RFO:       req.RFO,
		SoF:       req.SoF,
		VendorID:  req.VendorID,
		UserID:    callerID(r),
	}
	created, err := s.Incidents.Create(r.Context(), in, corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) updateIncident(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if _, err := uuid.Parse(id); err != nil {
		writeError(w, http.StatusBadRequest, "invalid incident id")
		return
	}
	var req incidentRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	in := models.IncidentInput{
		TargetID:  req.TargetID,
		StartedAt: req.StartedAt,
		EndedAt:   req.EndedAt,
		RFO:       req.RFO,
		SoF:       req.SoF,
		VendorID:  req.VendorID,
		UserID:    callerID(r),
	}
	updated, err := s.Incidents.Update(r.Context(), id, in, corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// callerID returns the authenticated user id to stamp on a write, or nil.
func callerID(r *http.Request) *string {
	claims := ClaimsFrom(r)
	if claims == nil || claims.UserID == "" {
		return nil
	}
	id := claims.UserID
	return &id
}
