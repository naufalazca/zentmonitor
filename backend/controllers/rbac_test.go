package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"zentmonitor/services"
)

func roleFilter(role string) http.Handler {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	return jwtAuth(services.NewAuthService(nil, []byte(testSecret)))(
		RequireRole(role)(ok),
	)
}

func TestRequireRole(t *testing.T) {
	cases := []struct {
		name    string
		token   string
		allowed string
		code    int
	}{
		{"superadmin allowed", "superadmin", "superadmin", http.StatusOK},
		{"manager allowed", "manager", "manager", http.StatusOK},
		{"client denied superadmin route", "client", "superadmin", http.StatusForbidden},
	}
	for _, c := range cases {
		h := roleFilter(c.allowed)
		req := httptest.NewRequest(http.MethodDelete, "/api/targets/x", nil)
		req.Header.Set("Authorization", "Bearer "+mintToken(t, c.token, nil, time.Now().Add(time.Hour)))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != c.code {
			t.Errorf("%s: code=%d want %d", c.name, rec.Code, c.code)
		}
	}
}

func TestCorporateScope(t *testing.T) {
	corp := "corp-1"
	client := mintToken(t, "client", &corp, time.Now().Add(time.Hour))
	admin := mintToken(t, "superadmin", nil, time.Now().Add(time.Hour))

	check := func(token string) string {
		var got string
		h := jwtAuth(services.NewAuthService(nil, []byte(testSecret)))(
			http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				got = corporateScope(r)
			}))
		req := httptest.NewRequest(http.MethodGet, "/api/targets", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		h.ServeHTTP(httptest.NewRecorder(), req)
		return got
	}

	if got := check(client); got != corp {
		t.Errorf("client scope=%q want %q", got, corp)
	}
	if got := check(admin); got != "" {
		t.Errorf("superadmin scope=%q want empty", got)
	}
}
