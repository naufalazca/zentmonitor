package services

import (
	"context"
	"log/slog"
	"time"

	"zentmonitor/models"
)

// appProblemIdle is how long an app problem may stay quiet before it counts as
// recovered. App failures have no explicit recovery signal; silence is it.
const appProblemIdle = 24 * time.Hour

// ProblemService is the write path for the problem log (poller + HTTP
// middleware) and the read path for the API.
type ProblemService struct {
	db *models.DB
	// retention is how long a resolved row is kept before it is purged.
	// Zero means never: keeping the history is the point of the log.
	retention time.Duration
	// push notifies subscribed browsers when a problem opens; nil disables.
	push *PushService
	// webhook POSTs device-down problems to n8n; disabled when URL is unset.
	webhook *WebhookNotifier
}

// NewProblemService builds the service. retentionDays <= 0 disables purging
// entirely, which is the default: an operator reviewing an incident months
// later must still find it.
func NewProblemService(db *models.DB, retentionDays int, push *PushService, webhook *WebhookNotifier) *ProblemService {
	s := &ProblemService{db: db, push: push, webhook: webhook}
	if retentionDays > 0 {
		s.retention = time.Duration(retentionDays) * 24 * time.Hour
	}
	return s
}

// Record writes a problem. Callers that cannot surface the error (middleware)
// log and continue; the problem log must never break the request or poll that
// produced it. A newly opened row also sends a Web Push notification.
func (s *ProblemService) Record(ctx context.Context, in models.ProblemInput) error {
	_, _, err := s.RecordProblem(ctx, in)
	return err
}

// downConfirmWindow is how recent the previous icmp.up=0 sample must be for a
// device-down alarm to fire: two failed polls in a row, never one. A lossy path
// drops all four probes of a single round often enough to make one-strike
// alarming useless. ponytail: fixed 15m covers the 300s cadence three times
// over; make it per-target if the cadence ever stops being constant.
const downConfirmWindow = 15 * time.Minute

// RecordProblem is Record plus the created/name result. It matches
// poller.ProblemRecorder, so the poller can write through the service and
// trigger pushes for device-down alarms. A down kind is confirmed against the
// previous sample first: one missing round on its own opens nothing and alerts
// nobody, the sample itself is already in metrics for the charts.
func (s *ProblemService) RecordProblem(ctx context.Context, in models.ProblemInput) (bool, string, error) {
	if in.TargetID != nil && downKinds[in.Kind] {
		prevUp, ok, err := s.db.LastUpSample(ctx, *in.TargetID, downConfirmWindow)
		if err != nil {
			// Fail open: the DB call that records the problem is the same pool,
			// so a broken read means a real outage would go unreported.
			slog.Warn("problems: down confirm lookup failed", "err", err)
		} else if ok && prevUp > 0 {
			// Only a stored up-sample proves this is one missed round. No
			// recent sample at all means the poll never wrote metrics (socket
			// error, dead collector) and must not silence the alarm forever.
			return false, "", nil
		}
	}
	created, targetName, err := s.db.RecordProblem(ctx, in)
	if err != nil {
		return false, "", err
	}
	s.push.NotifyProblem(ctx, in, targetName, created)
	s.webhook.NotifyProblem(ctx, in, targetName, created)
	return created, targetName, nil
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

// StartRetention runs one sweep per interval until ctx is done: app problems
// idle for a day are closed and, only when a retention was configured, resolved
// rows older than it are purged. Errors are logged and retried on the next tick.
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
	if s.retention <= 0 {
		return
	}
	purged, err := s.db.PurgeResolvedProblems(ctx, time.Now().Add(-s.retention))
	if err != nil {
		slog.Warn("problems: purge failed", "err", err)
	} else if purged > 0 {
		slog.Info("problems: purged resolved rows", "count", purged)
	}
}
