package models

import (
	"context"
	"time"
)

// insertWindow is the sample window for the insert rate, in seconds. It covers
// a full poll interval: at 300s polls a 60s window is empty 4 minutes out of 5,
// so the rate (and the "Tambah / hari" card derived from it) read 0.
const insertWindow = PollIntervalSeconds

type DBStats struct {
	Rows        int64   `json:"rows"`
	NetflowRows int64   `json:"netflow_rows"`
	RowsApprox  bool    `json:"rows_approximate"`
	InsertRate  float64 `json:"insert_rate"` // rows per second
	TotalBytes  int64   `json:"total_bytes"`
	Chunks      int     `json:"chunks"`
	Compressed  int     `json:"compressed_chunks"`
	// PgMemoryBytes is total Postgres shared-memory usage (pg_shmem_allocations).
	// Only set when the view is queryable (PG 13+, permitted role); otherwise the
	// UI hides it. Local dev Postgres without access simply omits the row.
	PgMemoryBytes int64  `json:"pg_memory_bytes"`
	HasPgMemory   bool   `json:"has_pg_memory"`
	Error         string `json:"error,omitempty"`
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

	// NetFlow rows live in two hypertables, counted the same cheap way as
	// metrics. Missing tables (older DB) yield 0 instead of an error.
	var flowQuery string
	if hypertable {
		flowQuery = `
			SELECT COALESCE(sum(approximate_row_count(
			       format('%I.%I', hypertable_schema, hypertable_name)::regclass)), 0)
			FROM timescaledb_information.hypertables
			WHERE hypertable_name IN ('flow_as_aggregates', 'flow_ip_aggregates')`
	} else {
		flowQuery = `
			SELECT COALESCE((SELECT GREATEST(reltuples::bigint, 0) FROM pg_class
			                 WHERE oid = to_regclass('flow_as_aggregates')), 0)
			     + COALESCE((SELECT GREATEST(reltuples::bigint, 0) FROM pg_class
			                 WHERE oid = to_regclass('flow_ip_aggregates')), 0)`
	}
	if err := s.pool.QueryRow(ctx, flowQuery).Scan(&st.NetflowRows); err != nil {
		st.Error = err.Error()
		return st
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

	// Optional: total Postgres shared memory. pg_shmem_allocations exists on
	// PG 13+ but is not always readable (role perms, forks). Read failures are
	// swallowed so the row is simply hidden, never a stats error.
	var shmem int64
	if err := s.pool.QueryRow(ctx,
		`SELECT COALESCE(sum(allocated_size), 0) FROM pg_shmem_allocations`,
	).Scan(&shmem); err == nil {
		st.PgMemoryBytes = shmem
		st.HasPgMemory = true
	}
	return st
}
