package controllers

import (
	"context"
	"net/http"
	"time"

	"zentmonitor/models"
	"zentmonitor/poller"
)

type monitoringServer struct {
	Goroutines    int     `json:"goroutines"`
	HeapAllocMB   float64 `json:"heap_alloc_mb"`
	InFlight      int64   `json:"in_flight"`
	TotalRequests int64   `json:"total_requests"`
	UptimeSeconds int64   `json:"uptime_seconds"`
}

type monitoringRequests struct {
	PerSecond float64 `json:"per_second"`
	ErrorRate float64 `json:"error_rate"`
}

type monitoringDatabase struct {
	Reachable   bool           `json:"reachable"`
	LatencyMS   int64          `json:"latency_ms"`
	TimescaleDB bool           `json:"timescaledb"`
	Hypertable  bool           `json:"metrics_hypertable"`
	Stats       models.DBStats `json:"stats"`
	Error       string         `json:"error"`
}

type monitoringPoller struct {
	Running         bool       `json:"running"`
	Workers         int        `json:"workers"`
	LastPollAt      *time.Time `json:"last_poll_at"`
	IntervalSeconds int        `json:"interval_seconds"`
	Healthy         bool       `json:"healthy"`
}

type monitoringResponse struct {
	Status    string             `json:"status"`
	Timestamp time.Time          `json:"timestamp"`
	Server    monitoringServer   `json:"server"`
	Requests  monitoringRequests `json:"requests"`
	Database  monitoringDatabase `json:"database"`
	Poller    monitoringPoller   `json:"poller"`
}

// monitoring reports HTTP/runtime load, database health and poller freshness.
// It always answers 200 with status "ok" or "degraded" so the UI can render the
// report itself instead of treating degradation as a transport error.
func (s *Server) monitoring(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	dbH := models.DBHealth{}
	if s.DBHealth != nil {
		dbH = s.DBHealth(ctx)
	}
	pH := poller.PollerHealth{}
	if s.PollerHealth != nil {
		pH = s.PollerHealth(time.Now())
	}
	hs := httpSnapshot{}
	if s.HTTP != nil {
		hs = s.HTTP.Snapshot()
	}

	degraded := !dbH.Reachable || dbH.Error != "" || dbH.Stats.Error != "" ||
		(dbH.TimescaleDB && !dbH.Hypertable) || !pH.Healthy
	status := "ok"
	if degraded {
		status = "degraded"
	}

	writeJSON(w, http.StatusOK, monitoringResponse{
		Status:    status,
		Timestamp: time.Now().UTC(),
		Server: monitoringServer{
			Goroutines:    hs.Goroutines,
			HeapAllocMB:   hs.HeapAllocMB,
			InFlight:      hs.InFlight,
			TotalRequests: hs.TotalRequests,
			UptimeSeconds: hs.UptimeSeconds,
		},
		Requests: monitoringRequests{
			PerSecond: hs.RequestsPerSecond,
			ErrorRate: hs.ErrorRate,
		},
		Database: monitoringDatabase{
			Reachable:   dbH.Reachable,
			LatencyMS:   dbH.LatencyMS,
			TimescaleDB: dbH.TimescaleDB,
			Hypertable:  dbH.Hypertable,
			Stats:       dbH.Stats,
			Error:       dbH.Error,
		},
		Poller: monitoringPoller{
			Running:         pH.Running,
			Workers:         pH.Workers,
			LastPollAt:      pH.LastPollAt,
			IntervalSeconds: pH.IntervalSeconds,
			Healthy:         pH.Healthy,
		},
	})
}
