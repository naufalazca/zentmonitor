package models

import (
	"context"
	"time"
)

type DBHealth struct {
	Reachable   bool   `json:"reachable"`
	TimescaleDB bool   `json:"timescaledb"`
	Hypertable  bool   `json:"metrics_hypertable"`
	LatencyMS   int64  `json:"latency_ms"`
	Error       string `json:"error,omitempty"`
}

// Health probes the pool and, when TimescaleDB is installed, checks that the
// metrics table is a hypertable. Plain Postgres without the extension is a
// supported fallback, not a degradation.
func (s *DB) Health(ctx context.Context) DBHealth {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	start := time.Now()
	if err := s.pool.Ping(ctx); err != nil {
		return DBHealth{LatencyMS: time.Since(start).Milliseconds(), Error: err.Error()}
	}
	h := DBHealth{Reachable: true, LatencyMS: time.Since(start).Milliseconds()}

	var hasTimescale bool
	if err := s.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')`,
	).Scan(&hasTimescale); err != nil {
		h.Error = err.Error()
		return h
	}
	h.TimescaleDB = hasTimescale
	if !hasTimescale {
		return h
	}

	var hasHypertable bool
	if err := s.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'metrics')`,
	).Scan(&hasHypertable); err != nil {
		h.Error = err.Error()
		return h
	}
	h.Hypertable = hasHypertable
	return h
}
