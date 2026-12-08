package services

import (
	"context"
	"log/slog"
	"time"

	"zentmonitor/models"
)

// problemRetention is how long a resolved problem row is kept before purge.
const problemRetention = 30 * 24 * time.Hour

// appProblemIdle is how long an app problem may stay quiet before it counts as
// recovered. App failures have no explicit recovery signal; silence is it.
const appProblemIdle = 24 * time.Hour

// ProblemService is the write path for the problem log (poller + HTTP
// middleware) and the read path for the API.
type ProblemService struct {
	db *models.DB
}

func NewProblemService(db *models.DB) *ProblemService {
	return &ProblemService{db: db}
}

// Record writes a problem. Callers that cannot surface the error (poller,
// middleware) log and continue; the problem log must never break the request or
// poll that produced it.
func (s *ProblemService) Record(ctx context.Context, in models.ProblemInput) error {
	return s.db.RecordProblem(ctx, in)
}

func (s *ProblemService) ResolveTarget(ctx context.Context, targetID string) error {
	return s.db.ResolveTargetProblems(ctx, targetID)
}

func (s *ProblemService) List(ctx context.Context, f models.ProblemFilter) (models.ProblemPage, error) {
	f, err := models.NormalizeProblemFilter(f)
	if err != nil {
		return models.ProblemPage{}, &ValidationError{Msg: err.Error()}
	}
	return s.db.ListProblems(ctx, f)
}

// StartRetention runs one sweep per interval until ctx is done: resolved rows
// older than 30 days are purged and app problems idle for a day are closed.
// Errors are logged and retried on the next tick.
func (s *ProblemService) StartRetention(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 24 * time.Hour
	}
	s.sweep(ctx)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweep(ctx)
		}
	}
}

func (s *ProblemService) sweep(ctx context.Context) {
	closed, err := s.db.ResolveStaleProblems(ctx, "app", time.Now().Add(-appProblemIdle))
	if err != nil {
		slog.Warn("problems: stale app resolve failed", "err", err)
	} else if closed > 0 {
		slog.Info("problems: closed idle app problems", "count", closed)
	}
	purged, err := s.db.PurgeResolvedProblems(ctx, time.Now().Add(-problemRetention))
	if err != nil {
		slog.Warn("problems: purge failed", "err", err)
	} else if purged > 0 {
		slog.Info("problems: purged resolved rows", "count", purged)
	}
}
