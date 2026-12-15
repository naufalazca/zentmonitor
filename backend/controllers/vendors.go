package controllers

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"zentmonitor/models"
)

type vendorRequest struct {
	Name string `json:"name"`
}

func (req vendorRequest) toModel() models.Vendor {
	return models.Vendor{Name: req.Name}
}

func (s *Server) listVendors(w http.ResponseWriter, r *http.Request) {
	list, err := s.Vendors.List(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createVendor(w http.ResponseWriter, r *http.Request) {
	var req vendorRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	created, err := s.Vendors.Create(r.Context(), req.toModel())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) updateVendor(w http.ResponseWriter, r *http.Request) {
	if _, err := uuid.Parse(chi.URLParam(r, "id")); err != nil {
		writeError(w, http.StatusBadRequest, "invalid vendor id")
		return
	}
	var req vendorRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	v := req.toModel()
	v.ID = chi.URLParam(r, "id")
	updated, err := s.Vendors.Update(r.Context(), v)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) deleteVendor(w http.ResponseWriter, r *http.Request) {
	if _, err := uuid.Parse(chi.URLParam(r, "id")); err != nil {
		writeError(w, http.StatusBadRequest, "invalid vendor id")
		return
	}
	if err := s.Vendors.Delete(r.Context(), chi.URLParam(r, "id")); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
