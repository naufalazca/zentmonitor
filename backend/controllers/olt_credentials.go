package controllers

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
)

type oltCredentialRequest struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
}

func (req oltCredentialRequest) toModel() models.OLTCredential {
	return models.OLTCredential{
		Name:     req.Name,
		Kind:     req.Kind,
		Host:     req.Host,
		Port:     req.Port,
		Username: req.Username,
		Password: req.Password,
	}
}

func (s *Server) listOLTCredentials(w http.ResponseWriter, r *http.Request) {
	list, err := s.Credentials.List(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) getOLTCredential(w http.ResponseWriter, r *http.Request) {
	c, err := s.Credentials.Get(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) createOLTCredential(w http.ResponseWriter, r *http.Request) {
	var req oltCredentialRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	created, err := s.Credentials.Create(r.Context(), req.toModel())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) updateOLTCredential(w http.ResponseWriter, r *http.Request) {
	var req oltCredentialRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	c := req.toModel()
	c.ID = chi.URLParam(r, "id")
	updated, err := s.Credentials.Update(r.Context(), c)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) deleteOLTCredential(w http.ResponseWriter, r *http.Request) {
	if err := s.Credentials.Delete(r.Context(), chi.URLParam(r, "id")); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
