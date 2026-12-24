package poller

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"zentmonitor/models"
)

// ProblemRecorder is the slice of the problem log the poller writes to. It is
// optional: a nil recorder (tests, tooling) turns every call into a no-op.
type ProblemRecorder interface {
	RecordProblem(ctx context.Context, in models.ProblemInput) (bool, string, error)
	ResolveTargetProblems(ctx context.Context, targetID string) error
}

// problemReporter records poller problems with one fingerprint per target and
// kind, and remembers what a cycle recorded so a single failure (e.g. an ICMP
// layer error that also pops out of Collect) is logged once, not twice.
type problemReporter struct {
	rec      ProblemRecorder
	targetID string
	fired    map[string]bool
}

type reporterKey struct{}

// reporterFor returns the cycle's reporter from ctx, or builds one when the
// store implements ProblemRecorder (nil otherwise). Sharing one reporter per
// poll cycle is what lets pollOne see what the collector already recorded.
func reporterFor(ctx context.Context, store Store, targetID string) *problemReporter {
	if r, ok := ctx.Value(reporterKey{}).(*problemReporter); ok && r != nil {
		return r
	}
	rec, ok := store.(ProblemRecorder)
	if !ok {
		return nil
	}
	return &problemReporter{rec: rec, targetID: targetID, fired: make(map[string]bool)}
}

// withReporter pins the cycle's reporter onto ctx so nested collectors reuse it.
func withReporter(ctx context.Context, r *problemReporter) context.Context {
	if r == nil {
		return ctx
	}
	return context.WithValue(ctx, reporterKey{}, r)
}

// report records one problem of the given kind. Severity is fixed per kind by
// the call sites; repeated calls of the same kind in one cycle are no-ops.
func (r *problemReporter) report(ctx context.Context, kind, severity, message, detail string) {
	if r == nil || r.fired[kind] {
		return
	}
	// Shutdown artefact: parent ctx canceled because the process is exiting,
	// not a device failure. DeadlineExceeded is a real timeout and still logs.
	if errors.Is(ctx.Err(), context.Canceled) {
		return
	}
	r.fired[kind] = true
	// The poll context may already be expired (timeout that caused the failure);
	// the write must still land.
	wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_, _, err := r.rec.RecordProblem(wctx, models.ProblemInput{
		Source:      "poller",
		Kind:        kind,
		Severity:    severity,
		Fingerprint: "poller:" + r.targetID + ":" + kind,
		TargetID:    &r.targetID,
		Message:     message,
		Detail:      detail,
	})
	if err != nil {
		slog.Warn("problems: record failed", "target", r.targetID, "kind", kind, "err", err)
	}
}

// resolved closes every open poller problem of the target after a fully clean
// cycle. A one-statement UPDATE even when nothing is open.
func (r *problemReporter) resolved(ctx context.Context) {
	if r == nil {
		return
	}
	wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := r.rec.ResolveTargetProblems(wctx, r.targetID); err != nil {
		slog.Warn("problems: resolve failed", "target", r.targetID, "err", err)
	}
}

// failed reports whether this cycle already recorded a problem of a kind.
func (r *problemReporter) failed(kind string) bool {
	return r != nil && r.fired[kind]
}

// clean reports whether this cycle recorded nothing. Nil-safe.
func (r *problemReporter) clean() bool {
	return r == nil || len(r.fired) == 0
}
