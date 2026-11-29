package controllers

import (
	"net/http"
	"runtime"
	"sync"
	"sync/atomic"
	"time"
)

const metricsWindowSeconds = 60

// httpMetrics keeps in-memory request counters: lifetime totals plus a rolling
// 60-second window of request/error buckets. State resets on restart by design.
type httpMetrics struct {
	totalRequests atomic.Int64
	totalErrors   atomic.Int64
	inFlight      atomic.Int64
	startedUnix   atomic.Int64

	mu            sync.Mutex
	currentSecond atomic.Int64
	requests      [metricsWindowSeconds]atomic.Int64
	errors        [metricsWindowSeconds]atomic.Int64
}

func NewHTTPMetrics() *httpMetrics {
	m := &httpMetrics{}
	now := time.Now().Unix()
	m.startedUnix.Store(now)
	m.currentSecond.Store(now)
	return m
}

// advance clears bucket slots for every second that elapsed since the last
// write. The fast path is lock-free; the lock is taken at most once per second.
func (m *httpMetrics) advance(now int64) {
	if now == m.currentSecond.Load() {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	prev := m.currentSecond.Load()
	if now <= prev {
		return
	}
	if now-prev >= metricsWindowSeconds {
		for i := range m.requests {
			m.requests[i].Store(0)
			m.errors[i].Store(0)
		}
	} else {
		for s := prev + 1; s <= now; s++ {
			idx := s % metricsWindowSeconds
			m.requests[idx].Store(0)
			m.errors[idx].Store(0)
		}
	}
	m.currentSecond.Store(now)
}

func (m *httpMetrics) record(now int64, isError bool) {
	m.advance(now)
	idx := now % metricsWindowSeconds
	m.totalRequests.Add(1)
	m.requests[idx].Add(1)
	if isError {
		m.totalErrors.Add(1)
		m.errors[idx].Add(1)
	}
}

type httpSnapshot struct {
	RequestsPerSecond float64 `json:"per_second"`
	ErrorRate         float64 `json:"error_rate"`
	InFlight          int64   `json:"in_flight"`
	TotalRequests     int64   `json:"total_requests"`
	UptimeSeconds     int64   `json:"uptime_seconds"`
	Goroutines        int     `json:"goroutines"`
	HeapAllocMB       float64 `json:"heap_alloc_mb"`
}

func (m *httpMetrics) Snapshot() httpSnapshot {
	now := time.Now()
	m.advance(now.Unix())

	var requests, errors int64
	for i := range m.requests {
		requests += m.requests[i].Load()
		errors += m.errors[i].Load()
	}

	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	snap := httpSnapshot{
		RequestsPerSecond: float64(requests) / metricsWindowSeconds,
		InFlight:          m.inFlight.Load(),
		TotalRequests:     m.totalRequests.Load(),
		UptimeSeconds:     now.Unix() - m.startedUnix.Load(),
		Goroutines:        runtime.NumGoroutine(),
		HeapAllocMB:       float64(mem.HeapAlloc) / (1024 * 1024),
	}
	if requests > 0 {
		snap.ErrorRate = float64(errors) / float64(requests)
	}
	return snap
}

func (m *httpMetrics) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.inFlight.Add(1)
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			m.inFlight.Add(-1)
			m.record(time.Now().Unix(), sw.status >= http.StatusInternalServerError)
		}()
		next.ServeHTTP(sw, r)
	})
}

// statusWriter records the response status and stays transparent to chi
// middleware by exposing Unwrap (http.ResponseController).
type statusWriter struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (w *statusWriter) WriteHeader(code int) {
	if !w.wrote {
		w.status = code
		w.wrote = true
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(p []byte) (int, error) {
	if !w.wrote {
		w.status = http.StatusOK
		w.wrote = true
	}
	return w.ResponseWriter.Write(p)
}

func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}
