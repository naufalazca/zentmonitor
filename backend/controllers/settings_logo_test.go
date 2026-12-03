package controllers

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"zentmonitor/services"
)

// The login page has no token, so the logo must be readable anonymously.
func TestCompanyLogoIsPublic(t *testing.T) {
	path := filepath.Join(t.TempDir(), "company.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\n"), 0o644); err != nil {
		t.Fatalf("seed logo: %v", err)
	}
	s := &Server{
		Auth:            services.NewAuthService(nil, []byte(testSecret)),
		HTTP:            NewHTTPMetrics(),
		CompanyLogoPath: path,
	}
	h := NewRouter(s, "", s.HTTP)

	req := httptest.NewRequest(http.MethodGet, "/api/settings/logo", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("anonymous logo code=%d want 200", rec.Code)
	}
}
