package controllers

import (
	"net/http"

	"zentmonitor/services"
)

type discoverResponse struct {
	OK         bool     `json:"ok"`
	Error      string   `json:"error,omitempty"`
	Hint       string   `json:"hint,omitempty"`
	Sys        any      `json:"sys,omitempty"`
	Vendor     string   `json:"vendor,omitempty"`
	Profile    string   `json:"profile,omitempty"`
	Groups     []string `json:"groups,omitempty"`
	Interfaces any      `json:"interfaces,omitempty"`
}

// discover runs one-shot SNMP discovery. Discovery failures are a normal part
// of onboarding, so this always replies HTTP 200 with ok:false — never a 4xx/5xx.
func (s *Server) discover(w http.ResponseWriter, r *http.Request) {
	var req services.DiscoveryRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	res, derr := s.Discovery.Discover(r.Context(), req)
	if derr != nil {
		writeJSON(w, http.StatusOK, discoverResponse{OK: false, Error: derr.Message, Hint: derr.Hint})
		return
	}
	writeJSON(w, http.StatusOK, discoverResponse{
		OK:         true,
		Sys:        res.Sys,
		Vendor:     res.Vendor,
		Profile:    res.Profile,
		Groups:     res.Groups,
		Interfaces: res.Interfaces,
	})
}
