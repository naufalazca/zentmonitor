package controllers

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
)

type pageLayoutRequest struct {
	Widgets []models.PageWidget `json:"widgets"`
}

// layoutTargetUser returns which user's layout the request addresses. Everyone
// reads their own; a superadmin may pass ?user_id= to arrange another user's.
func layoutTargetUser(r *http.Request) string {
	claims := ClaimsFrom(r)
	if claims == nil {
		return ""
	}
	if claims.Role == models.RoleSuperadmin {
		if id := r.URL.Query().Get("user_id"); id != "" {
			return id
		}
	}
	return claims.UserID
}

func (s *Server) getPageLayout(w http.ResponseWriter, r *http.Request) {
	layout, err := s.PageLayout.Get(r.Context(), chi.URLParam(r, "page"), layoutTargetUser(r))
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
	layout, err := s.PageLayout.Save(r.Context(), chi.URLParam(r, "page"), layoutTargetUser(r), req.Widgets)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, layout)
}
