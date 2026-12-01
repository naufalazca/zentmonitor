package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"zentmonitor/services"
)

func TestLayoutTargetUser(t *testing.T) {
	h := jwtAuth(services.NewAuthService(nil, []byte(testSecret)))(
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Target", layoutTargetUser(r))
		}))

	check := func(token, url, want string) {
		req := httptest.NewRequest(http.MethodGet, url, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if got := rec.Header().Get("X-Target"); got != want {
			t.Errorf("%s: target=%q want %q", url, got, want)
		}
	}

	admin := mintToken(t, "superadmin", nil, time.Now().Add(time.Hour))
	manager := mintToken(t, "manager", nil, time.Now().Add(time.Hour))

	// Superadmin defaults to self and may arrange another user.
	check(admin, "/api/page-layouts/dashboard", "user-1")
	check(admin, "/api/page-layouts/dashboard?user_id=user-2", "user-2")
	// Non-superadmin is pinned to self even when asking for another user.
	check(manager, "/api/page-layouts/dashboard?user_id=user-2", "user-1")
}
