package models

import (
	"context"
	"time"
)

// insertWindow is the sample window for the insert rate, in seconds. One minute
// matches the slowest default poll interval so a healthy system always has rows
// in it.
const insertWindow = 60

type DBStats struct {
	Rows           int64   `json:"rows"`
	RowsApprox     bool    `json:"rows_approximate"`
	InsertRate     float64 `json:"insert_rate"` // rows per second
	TotalBytes     int64   `json:"total_bytes"`
	Chunks         int     `json:"chunks"`
	Compressed     int     `json:"compressed_chunks"`
	Error          string  `json:"error,omitempty"`
}

type DBHealth struct {
	Reachable   bool    `json:"reachable"`
	TimescaleDB bool    `json:"timescaledb"`
	Hypertable  bool    `json:"metrics_hypertable"`
	LatencyMS   int64   `json:"latency_ms"`
	Stats       DBStats `json:"stats"`
	Error       string  `json:"error,omitempty"`
}

// Health probes the pool, then reports metrics storage size and write rate.
// Plain Postgres without the extension is a supported fallback, not a
// degradation.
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
		h.Stats = s.stats(ctx, false)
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
	h.Stats = s.stats(ctx, hasHypertable)
	return h
}

// stats reports how big metrics is and how fast it grows.
//
// The row count is approximate on purpose: count(*) scans every chunk and this
// endpoint is polled every 10s by the UI, so it would become the most expensive
// query in the app. approximate_row_count() and reltuples read per-chunk
// statistics in constant time. The insert rate is measured, not estimated: it
// counts rows that actually landed in the last minute, which is a cheap
// time-bounded index scan.
func (s *DB) stats(ctx context.Context, hypertable bool) DBStats {
	var st DBStats
	var recent int64

	if hypertable {
		if err := s.pool.QueryRow(ctx, `
			SELECT approximate_row_count('metrics'),
			       hypertable_size('metrics'),
			       count(*), count(*) FILTER (WHERE is_compressed)
			FROM timescaledb_information.chunks
			WHERE hypertable_name = 'metrics'`,
		).Scan(&st.Rows, &st.TotalBytes, &st.Chunks, &st.Compressed); err != nil {
			st.Error = err.Error()
			return st
		}
	} else {
		// Plain-Postgres fallback: reltuples and total relation size, since
		// approximate_row_count() and hypertable_size() need the extension.
		if err := s.pool.QueryRow(ctx, `
			SELECT (SELECT reltuples::bigint FROM pg_class WHERE oid = 'metrics'::regclass),
			       pg_total_relation_size('metrics'::regclass)`,
		).Scan(&st.Rows, &st.TotalBytes); err != nil {
			st.Error = err.Error()
			return st
		}
	}

	if err := s.pool.QueryRow(ctx,
		`SELECT count(*) FROM metrics WHERE ts > now() - make_interval(secs => $1)`,
		insertWindow,
	).Scan(&recent); err != nil {
		st.Error = err.Error()
		return st
	}

	st.RowsApprox = true
	st.InsertRate = float64(recent) / insertWindow
	return st
}
