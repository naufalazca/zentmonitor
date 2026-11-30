package controllers

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
	"zentmonitor/services"
)

type userRequest struct {
	Username    string  `json:"username"`
	Password    string  `json:"password"`
	Role        string  `json:"role"`
	CorporateID *string `json:"corporate_id"`
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	list, err := s.Users.List(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) {
	var req userRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	created, err := s.Users.Create(r.Context(), services.CreateUserInput{
		Username:    req.Username,
		Password:    req.Password,
		Role:        req.Role,
		CorporateID: req.CorporateID,
	})
	if err != nil {
		writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) deleteUser(w http.ResponseWriter, r *http.Request) {
	err := s.Users.Delete(r.Context(), chi.URLParam(r, "id"))
	switch {
	case errors.Is(err, services.ErrLastSuperadmin):
		writeError(w, http.StatusConflict, err.Error())
	case err != nil:
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type corporateRequest struct {
	Name string `json:"name"`
}

func (s *Server) listCorporates(w http.ResponseWriter, r *http.Request) {
	list, err := s.Users.Corporates(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) createCorporate(w http.ResponseWriter, r *http.Request) {
	var req corporateRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	created, err := s.Users.CreateCorporate(r.Context(), req.Name)
	if err != nil {
		writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) updateCorporate(w http.ResponseWriter, r *http.Request) {
	var req corporateRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	updated, err := s.Users.UpdateCorporate(r.Context(), chi.URLParam(r, "id"), req.Name)
	if err != nil {
		writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) deleteCorporate(w http.ResponseWriter, r *http.Request) {
	if err := s.Users.DeleteCorporate(r.Context(), chi.URLParam(r, "id")); err != nil {
		switch {
		case errors.Is(err, models.ErrCorporateInUse):
			writeError(w, http.StatusConflict, err.Error())
		default:
			writeServiceError(w, err)
		}
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func writeUserError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, models.ErrDuplicateUsername):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, models.ErrCorporateNotFound):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, services.ErrInvalidRole),
		errors.Is(err, services.ErrClientNeedsCorp),
		errors.Is(err, services.ErrWeakPassword),
		errors.Is(err, services.ErrMissingUsername):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		writeServiceError(w, err)
	}
}
