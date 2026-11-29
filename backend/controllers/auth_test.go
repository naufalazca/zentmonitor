package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBasicAuth(t *testing.T) {
	h := basicAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}), "admin", "secret")

	cases := []struct {
		name, user, pass string
		code             int
	}{
		{"valid", "admin", "secret", 200},
		{"wrong password", "admin", "nope", 401},
		{"wrong user", "root", "secret", 401},
		{"no credentials", "", "", 401},
	}
	for _, c := range cases {
		req := httptest.NewRequest(http.MethodGet, "/api/targets", nil)
		if c.user != "" || c.pass != "" {
			req.SetBasicAuth(c.user, c.pass)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != c.code {
			t.Errorf("%s: code=%d want %d", c.name, rec.Code, c.code)
		}
		if c.code == 401 && rec.Header().Get("WWW-Authenticate") == "" {
			t.Errorf("%s: missing WWW-Authenticate", c.name)
		}
	}
}
