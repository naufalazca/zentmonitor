package controllers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"zentmonitor/models"
	"zentmonitor/poller"
	"zentmonitor/services"
)

func TestMonitoringStatus(t *testing.T) {
	cases := []struct {
		name     string
		db       models.DBHealth
		poll     poller.PollerHealth
		wantCode string
	}{
		{"all healthy", models.DBHealth{Reachable: true}, poller.PollerHealth{Running: true, Healthy: true}, "ok"},
		{"db down", models.DBHealth{Reachable: false, Error: "boom"}, poller.PollerHealth{Healthy: true}, "degraded"},
		{"timescale without hypertable", models.DBHealth{Reachable: true, TimescaleDB: true}, poller.PollerHealth{Healthy: true}, "degraded"},
		{"plain postgres ok", models.DBHealth{Reachable: true}, poller.PollerHealth{Healthy: true}, "ok"},
		{"stale poller", models.DBHealth{Reachable: true}, poller.PollerHealth{Running: true}, "degraded"},
	}
	for _, c := range cases {
		s := &Server{
			Auth:         services.NewAuthService(nil, []byte(testSecret)),
			DBHealth:     func(context.Context) models.DBHealth { return c.db },
			PollerHealth: func(time.Time) poller.PollerHealth { return c.poll },
			HTTP:         NewHTTPMetrics(),
		}
		h := NewRouter(s, "", s.HTTP)

		req := httptest.NewRequest(http.MethodGet, "/api/monitoring", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s: anonymous code=%d want 401", c.name, rec.Code)
		}

		req = httptest.NewRequest(http.MethodGet, "/api/monitoring", nil)
		req.Header.Set("Authorization", "Bearer "+mintToken(t, "superadmin", nil, time.Now().Add(time.Hour)))
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: code=%d want 200", c.name, rec.Code)
		}
		var body struct {
			Status   string `json:"status"`
			Requests struct {
				PerSecond float64 `json:"per_second"`
			} `json:"requests"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s: decode: %v", c.name, err)
		}
		if body.Status != c.wantCode {
			t.Fatalf("%s: status=%q want %q", c.name, body.Status, c.wantCode)
		}
	}
}

func TestHTTPMetricsSnapshot(t *testing.T) {
	m := NewHTTPMetrics()
	ok := &statusWriter{ResponseWriter: httptest.NewRecorder(), status: http.StatusOK}
	ok.WriteHeader(http.StatusOK)
	m.record(time.Now().Unix(), false)

	bad := &statusWriter{ResponseWriter: httptest.NewRecorder(), status: http.StatusInternalServerError}
	bad.WriteHeader(http.StatusInternalServerError)
	m.record(time.Now().Unix(), true)

	snap := m.Snapshot()
	if snap.TotalRequests != 2 || snap.ErrorRate != 0.5 {
		t.Fatalf("snapshot=%+v want 2 requests, 0.5 error rate", snap)
	}
	if snap.RequestsPerSecond <= 0 {
		t.Fatalf("requests_per_second should be > 0: %+v", snap)
	}
}
