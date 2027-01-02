package controllers

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
	"zentmonitor/services"
)

type targetRequest struct {
	Name            string          `json:"name"`
	Kind            models.Kind     `json:"kind"`
	Config          json.RawMessage `json:"config"`
	IntervalSeconds int             `json:"interval_seconds"`
	TimeoutSeconds  int             `json:"timeout_seconds"`
	Enabled         *bool           `json:"enabled"`
	CorporateID     *string         `json:"corporate_id"`
	VendorID        *string         `json:"vendor_id"`
	CircuitID       *string         `json:"circuit_id"`
	// SLATargetPct: nil = unchanged, 0 = clear the override, otherwise the
	// per-device SLA target percentage.
	SLATargetPct *float64 `json:"sla_target_pct"`
	// ConfirmRemovedInterfaces lets a client acknowledge that shrinking the
	// SNMP interface allowlist deletes the removed interfaces' metrics.
	ConfirmRemovedInterfaces []string `json:"confirm_removed_interfaces"`
}

// normalizeID trims an optional id. nil means the field was omitted
// ("unchanged"); an explicit empty string is preserved so the service can
// clear the stored value.
func normalizeID(id *string) *string {
	if id == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*id)
	return &trimmed
}

// normalizeText trims an optional free-text field; nil stays "unchanged" and
// an explicit empty string is preserved so the service can clear it.
func normalizeText(s *string) *string {
	if s == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*s)
	return &trimmed
}

func (req targetRequest) toTarget() models.Target {
	t := models.Target{
		Name:            req.Name,
		Kind:            req.Kind,
		Config:          req.Config,
		IntervalSeconds: req.IntervalSeconds,
		TimeoutSeconds:  req.TimeoutSeconds,
		Enabled:         true,
		CorporateID:     req.CorporateID,
		VendorID:        normalizeID(req.VendorID),
		CircuitID:       normalizeText(req.CircuitID),
		SLATargetPct:    req.SLATargetPct,
	}
	if req.Enabled != nil {
		t.Enabled = *req.Enabled
	}
	return t
}

func (s *Server) listTargets(w http.ResponseWriter, r *http.Request) {
	list, err := s.Targets.List(r.Context(), corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) getTarget(w http.ResponseWriter, r *http.Request) {
	t, err := s.Targets.Get(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	// A client must not read a target outside its corporate; 404 keeps the
	// existence of other corporates' targets private.
	if !canAccessTarget(r, t) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) createTarget(w http.ResponseWriter, r *http.Request) {
	var req targetRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	created, err := s.Targets.Create(r.Context(), req.toTarget())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) updateTarget(w http.ResponseWriter, r *http.Request) {
	var req targetRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	t := req.toTarget()
	t.ID = chi.URLParam(r, "id")
	result, err := s.Targets.Update(r.Context(), t, req.ConfirmRemovedInterfaces)
	if err != nil {
		var re *services.InterfaceRemovalError
		if errors.As(err, &re) {
			writeJSON(w, http.StatusConflict, map[string]any{
				"code":    "confirm_interface_removal",
				"error":   re.Error(),
				"removed": re.Removed,
				"labels":  re.Labels,
			})
			return
		}
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"target":   result.Target,
		"warnings": result.Warnings,
	})
}

func (s *Server) deleteTarget(w http.ResponseWriter, r *http.Request) {
	if err := s.Targets.Delete(r.Context(), chi.URLParam(r, "id")); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func writeServiceError(w http.ResponseWriter, err error) {
	var ve *services.ValidationError
	switch {
	case errors.Is(err, models.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, models.ErrInvalidTargetID):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, models.ErrPushEndpointOwned):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, models.ErrPushSubscriptionLimit):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, services.ErrPushRateLimited):
		writeError(w, http.StatusTooManyRequests, err.Error())
	case errors.As(err, &ve):
		writeError(w, http.StatusBadRequest, ve.Error())
	default:
		// Internal errors (DB, network, upstream) must not leak details to clients.
		slog.Error("request failed", "err", err)
		writeError(w, http.StatusInternalServerError, "terjadi kesalahan pada server")
	}
}
