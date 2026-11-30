package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"zentmonitor/services"
)

const testSecret = "test-secret"

func mintToken(t *testing.T, role string, corp *string, exp time.Time) string {
	t.Helper()
	claims := services.Claims{
		UserID:      "user-1",
		Role:        role,
		CorporateID: corp,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "user-1",
			ExpiresAt: jwt.NewNumericDate(exp),
		},
	}
	tok, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(testSecret))
	if err != nil {
		t.Fatalf("mint token: %v", err)
	}
	return tok
}

func TestJWTAuth(t *testing.T) {
	auth := services.NewAuthService(nil, []byte(testSecret))
	h := jwtAuth(auth)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ClaimsFrom(r) == nil {
			t.Error("claims missing from context")
		}
		w.WriteHeader(http.StatusOK)
	}))

	valid := mintToken(t, "client", nil, time.Now().Add(time.Hour))
	expired := mintToken(t, "client", nil, time.Now().Add(-time.Hour))

	cases := []struct {
		name   string
		header string
		code   int
	}{
		{"valid", "Bearer " + valid, http.StatusOK},
		{"missing", "", http.StatusUnauthorized},
		{"not bearer", "Basic abc", http.StatusUnauthorized},
		{"garbage", "Bearer nope", http.StatusUnauthorized},
		{"expired", "Bearer " + expired, http.StatusUnauthorized},
	}
	for _, c := range cases {
		req := httptest.NewRequest(http.MethodGet, "/api/targets", nil)
		if c.header != "" {
			req.Header.Set("Authorization", c.header)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != c.code {
			t.Errorf("%s: code=%d want %d", c.name, rec.Code, c.code)
		}
	}
}
