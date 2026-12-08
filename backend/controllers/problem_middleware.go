package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/go-chi/chi/v5"

	"zentmonitor/models"
	"zentmonitor/services"
)

// problemBodyLimit caps how much of a 5xx body is kept as the problem detail.
const problemBodyLimit = 2048

// problemRecorder persists a problem row for every HTTP 5xx and every panic.
// It sits inside middleware.Recoverer: a panic is recorded, then re-panicked so
// Recoverer still answers 500 as before. Recording errors only log — the log
// must never turn a handler response into a different failure.
func problemRecorder(svc *services.ProblemService) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		if svc == nil {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			pw := &problemWriter{ResponseWriter: w}
			recorded := false
			defer func() {
				if rec := recover(); rec != nil {
					if !recorded {
						recorded = true
						recordAppProblem(r, svc, "panic", "critical",
							"panic: "+sprintAny(rec), string(debug.Stack()))
					}
					panic(rec)
				}
				if pw.status >= http.StatusInternalServerError && !recorded {
					recorded = true
					recordAppProblem(r, svc, "http_5xx", "error",
						problemMessage(pw.body.Bytes(), pw.status), pw.body.String())
				}
			}()
			next.ServeHTTP(pw, r)
		})
	}
}

func recordAppProblem(r *http.Request, svc *services.ProblemService, kind, severity, message, detail string) {
	// The request context is cancelled when the response completes; the write
	// must outlive it or it is silently dropped.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Second)
	defer cancel()
	err := svc.Record(ctx, models.ProblemInput{
		Source:      "app",
		Kind:        kind,
		Severity:    severity,
		Fingerprint: "app:" + problemRoute(r) + ":" + kind,
		Message:     message,
		Detail:      detail,
	})
	if err != nil {
		slog.Warn("problems: record failed", "kind", kind, "err", err)
	}
}

// problemWriter captures the status and a bounded copy of the body. Like
// statusWriter it stays transparent via Unwrap.
type problemWriter struct {
	http.ResponseWriter
	status int
	wrote  bool
	body   bytes.Buffer
}

func (w *problemWriter) WriteHeader(code int) {
	if !w.wrote {
		w.status = code
		w.wrote = true
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *problemWriter) Write(p []byte) (int, error) {
	if !w.wrote {
		w.status = http.StatusOK
		w.wrote = true
	}
	if w.status >= http.StatusInternalServerError && w.body.Len() < problemBodyLimit {
		remaining := problemBodyLimit - w.body.Len()
		if len(p) < remaining {
			remaining = len(p)
		}
		w.body.Write(p[:remaining])
	}
	return w.ResponseWriter.Write(p)
}

func (w *problemWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// problemRoute labels the fingerprint with the chi route pattern so problems
// group per endpoint, not per URL id.
func problemRoute(r *http.Request) string {
	if rc := chi.RouteContext(r.Context()); rc != nil {
		if p := rc.RoutePattern(); p != "" {
			return p
		}
	}
	return r.URL.Path
}

func problemMessage(body []byte, status int) string {
	var payload struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &payload) == nil && payload.Error != "" {
		return payload.Error
	}
	return http.StatusText(status)
}

func sprintAny(v any) string {
	return fmt.Sprint(v)
}
