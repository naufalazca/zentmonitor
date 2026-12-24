package controllers

import "net/http"

type pushSubscribeRequest struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// pushKey reports whether Web Push is configured and the application server
// key the browser needs to subscribe. Authenticated manager/superadmin only.
func (s *Server) pushKey(w http.ResponseWriter, r *http.Request) {
	if s.Push == nil || !s.Push.Enabled() {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false, "public_key": ""})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":    true,
		"public_key": s.Push.PublicKey(),
	})
}

func (s *Server) subscribePush(w http.ResponseWriter, r *http.Request) {
	if s.Push == nil || !s.Push.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "notifikasi push belum dikonfigurasi")
		return
	}
	var req pushSubscribeRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	claims := ClaimsFrom(r)
	if claims == nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if err := s.Push.Subscribe(r.Context(), claims.UserID, req.Endpoint, req.Keys.P256dh, req.Keys.Auth); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) unsubscribePush(w http.ResponseWriter, r *http.Request) {
	if s.Push == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var req pushSubscribeRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	claims := ClaimsFrom(r)
	if claims == nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if err := s.Push.Unsubscribe(r.Context(), claims.UserID, req.Endpoint); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// testPush sends a test notification to the caller's own subscriptions.
func (s *Server) testPush(w http.ResponseWriter, r *http.Request) {
	if s.Push == nil {
		writeError(w, http.StatusServiceUnavailable, "notifikasi push belum dikonfigurasi")
		return
	}
	claims := ClaimsFrom(r)
	if claims == nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if err := s.Push.SendTest(r.Context(), claims.UserID); err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"sent": true})
}
