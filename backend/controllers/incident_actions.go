package controllers

import (
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"zentmonitor/models"
)

type incidentActionRequest struct {
	Action string `json:"action"`
}

func (s *Server) listIncidentActions(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid incident id")
		return
	}
	actions, err := s.Incidents.ListActions(r.Context(), id.String(), corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, actions)
}

func (s *Server) createIncidentAction(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid incident id")
		return
	}
	var req incidentActionRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	created, err := s.Incidents.CreateAction(r.Context(), id.String(), req.Action, callerID(r), corporateScope(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) deleteIncidentAction(w http.ResponseWriter, r *http.Request) {
	incidentID, actionID, ok := incidentActionParams(w, r)
	if !ok {
		return
	}
	if err := s.Incidents.DeleteAction(r.Context(), incidentID, actionID, corporateScope(r), s.Storage); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) uploadActionPhoto(w http.ResponseWriter, r *http.Request) {
	incidentID, actionID, ok := incidentActionParams(w, r)
	if !ok {
		return
	}
	// The cap includes multipart overhead (boundary, headers), so a photo at
	// the 10 MiB limit the UI enforces still fits inside the envelope.
	r.Body = http.MaxBytesReader(w, r.Body, (10<<20)+(64<<10))
	if err := r.ParseMultipartForm((10 << 20) + (64 << 10)); err != nil {
		writeError(w, http.StatusBadRequest, "file terlalu besar atau tidak valid")
		return
	}
	file, _, err := r.FormFile("photo")
	if err != nil {
		writeError(w, http.StatusBadRequest, "field photo wajib diisi")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, (10<<20)+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "file terlalu besar atau tidak valid")
		return
	}
	if len(data) > 10<<20 {
		writeError(w, http.StatusBadRequest, "foto terlalu besar")
		return
	}
	act, err := s.Incidents.SaveActionPhoto(r.Context(), incidentID, actionID, corporateScope(r), data, s.Storage)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, act)
}

func (s *Server) downloadActionPhoto(w http.ResponseWriter, r *http.Request) {
	incidentID, actionID, ok := incidentActionParams(w, r)
	if !ok {
		return
	}
	data, contentType, err := s.Incidents.ActionPhoto(r.Context(), incidentID, actionID, corporateScope(r), s.Storage)
	if err != nil {
		if errors.Is(err, models.ErrNotFound) {
			writeError(w, http.StatusNotFound, "foto tidak ditemukan")
			return
		}
		writeServiceError(w, err)
		return
	}
	// No-store: the object is replaced in place on re-upload and is private
	// incident data, so neither proxies nor the browser may cache it.
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(http.StatusOK)
	w.Write(data)
}

// incidentActionParams parses and returns both URL ids so a malformed id is a
// clean 400 instead of a database type error further down.
func incidentActionParams(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	incidentID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid incident id")
		return "", "", false
	}
	actionID, err := uuid.Parse(chi.URLParam(r, "actionId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid action id")
		return "", "", false
	}
	return incidentID.String(), actionID.String(), true
}
