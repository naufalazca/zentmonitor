package controllers

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
)

type pageLayoutRequest struct {
	Widgets []models.PageWidget `json:"widgets"`
}

func (s *Server) getPageLayout(w http.ResponseWriter, r *http.Request) {
	layout, err := s.PageLayout.Get(r.Context(), chi.URLParam(r, "page"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, layout)
}

func (s *Server) savePageLayout(w http.ResponseWriter, r *http.Request) {
	var req pageLayoutRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	layout, err := s.PageLayout.Save(r.Context(), chi.URLParam(r, "page"), req.Widgets)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, layout)
}
