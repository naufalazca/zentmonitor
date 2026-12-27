package controllers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
)

type topologyScanRequest struct {
	TargetID string `json:"target_id"`
}

type topologyLayoutRequest struct {
	Positions map[string]models.TopologyNodePosition `json:"positions"`
}

func (s *Server) getTopology(w http.ResponseWriter, r *http.Request) {
	graph, err := s.Topology.Graph(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, graph)
}

// scanTopology triggers a background SNMP neighbor scan. An empty body scans
// every enabled SNMP target; supplying target_id scans only that device.
func (s *Server) scanTopology(w http.ResponseWriter, r *http.Request) {
	var req topologyScanRequest
	if r.Body != nil {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			writeError(w, http.StatusBadRequest, "invalid JSON body: "+err.Error())
			return
		}
	}
	started, status, err := s.Topology.TriggerScan(r.Context(), req.TargetID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	if !started {
		writeJSON(w, http.StatusOK, map[string]any{
			"started":         false,
			"already_running": true,
			"status":          status,
		})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"started": true,
		"status":  status,
	})
}

func (s *Server) topologyScanStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.Topology.ScanStatus())
}

func (s *Server) targetNeighbors(w http.ResponseWriter, r *http.Request) {
	detail, err := s.Topology.TargetNeighbors(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) saveTopologyLayout(w http.ResponseWriter, r *http.Request) {
	var req topologyLayoutRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	var userID *string
	if claims := ClaimsFrom(r); claims != nil && claims.UserID != "" {
		id := claims.UserID
		userID = &id
	}
	saved, err := s.Topology.SaveLayout(r.Context(), req.Positions, userID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

func (s *Server) resetTopologyLayout(w http.ResponseWriter, r *http.Request) {
	if err := s.Topology.ResetLayout(r.Context()); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
