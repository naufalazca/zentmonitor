package controllers

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"zentmonitor/services"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type loginResponse struct {
	Token       string  `json:"token"`
	Username    string  `json:"username"`
	Role        string  `json:"role"`
	CorporateID *string `json:"corporate_id"`
}

// login exchanges a username/password for a signed JWT. All other /api routes
// read the token, not the credentials. Failed attempts are throttled per client
// IP (see login_throttle.go): 3 failures = 5 min, then 15 min, then 60 min, then
// permanent. A successful login clears the record.
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	ip := r.RemoteAddr // already normalized by realIP
	if left, perm := s.LoginThrottle.blocked(ip, time.Now()); perm || left > 0 {
		retry := 0
		if !perm {
			retry = int(math.Ceil(left.Seconds()))
			w.Header().Set("Retry-After", strconv.Itoa(retry))
		}
		writeError(w, http.StatusTooManyRequests,
			"terlalu banyak percobaan login; coba lagi nanti")
		return
	}

	var req loginRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.Username == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "username dan password wajib diisi")
		return
	}
	token, err := s.Auth.Login(r.Context(), req.Username, req.Password)
	if errors.Is(err, services.ErrInvalidCredentials) {
		s.LoginThrottle.fail(ip, time.Now())
		writeError(w, http.StatusUnauthorized, "username atau password salah")
		return
	}
	if err != nil {
		writeServiceError(w, err)
		return
	}
	s.LoginThrottle.reset(ip)
	claims, err := s.Auth.ValidateToken(token)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, loginResponse{
		Token:       token,
		Username:    req.Username,
		Role:        claims.Role,
		CorporateID: claims.CorporateID,
	})
}

// jwtAuth rejects any request without a valid bearer token and injects the
// claims into the context for downstream role/corporate checks.
func jwtAuth(auth *services.AuthService) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			header := r.Header.Get("Authorization")
			raw, ok := strings.CutPrefix(header, "Bearer ")
			if !ok || raw == "" {
				w.Header().Set("WWW-Authenticate", `Bearer realm="ZentMonitor"`)
				writeError(w, http.StatusUnauthorized, "unauthorized")
				return
			}
			claims, err := auth.ValidateToken(raw)
			if err != nil {
				w.Header().Set("WWW-Authenticate", `Bearer realm="ZentMonitor"`)
				writeError(w, http.StatusUnauthorized, "unauthorized")
				return
			}
			next.ServeHTTP(w, r.WithContext(withClaims(r.Context(), claims)))
		})
	}
}
