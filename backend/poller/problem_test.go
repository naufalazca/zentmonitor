package poller

import (
	"context"
	"errors"
	"strings"
	"testing"

	"zentmonitor/models"
)

// problemStore is a Store that also implements ProblemRecorder.
type problemStore struct {
	fakeStore
	recorded []models.ProblemInput
	resolved []string
}

func (f *problemStore) RecordProblem(_ context.Context, in models.ProblemInput) (bool, string, error) {
	f.recorded = append(f.recorded, in)
	return true, "", nil
}

func (f *problemStore) ResolveTargetProblems(_ context.Context, targetID string) error {
	f.resolved = append(f.resolved, targetID)
	return nil
}

// An enrichment failure is a problem without failing the whole poll, and it
// must not resolve the target in the same cycle.
func TestCollectDeviceRecordsEnrichFailure(t *testing.T) {
	fp := &problemStore{}
	tgt := models.Target{ID: "t1", Kind: models.KindSNMP}
	_, err := collectDevice(context.Background(), tgt,
		func(context.Context, models.Target) ([]models.Metric, error) { return []models.Metric{icmpMetric()}, nil },
		func(context.Context, models.Target) ([]models.Metric, error) { return nil, errors.New("snmp timeout") },
		reporterFor(context.Background(), fp, tgt.ID))
	if err != nil {
		t.Fatalf("poll failed on enrichment error: %v", err)
	}
	if len(fp.recorded) != 1 {
		t.Fatalf("recorded %d problems, want 1", len(fp.recorded))
	}
	got := fp.recorded[0]
	if got.Kind != "enrich_failed" || got.Source != "poller" || got.Severity != "error" {
		t.Fatalf("problem = %+v, want poller/enrich_failed/error", got)
	}
	if !strings.HasPrefix(got.Fingerprint, "poller:t1:") {
		t.Fatalf("fingerprint = %q, want poller:t1:*", got.Fingerprint)
	}
	if len(fp.resolved) != 0 {
		t.Fatalf("resolved %v in a failing cycle", fp.resolved)
	}
}

// A dead host is a warning problem, not an error.
func TestCollectDeviceRecordsUnreachable(t *testing.T) {
	fp := &problemStore{}
	tgt := models.Target{ID: "t2", Kind: models.KindSNMP}
	_, err := collectDevice(context.Background(), tgt,
		func(context.Context, models.Target) ([]models.Metric, error) {
			return []models.Metric{icmpDownMetric()}, nil
		},
		func(context.Context, models.Target) ([]models.Metric, error) { return nil, nil },
		reporterFor(context.Background(), fp, tgt.ID))
	if err != nil {
		t.Fatal(err)
	}
	if len(fp.recorded) != 1 || fp.recorded[0].Kind != "unreachable" || fp.recorded[0].Severity != "warning" {
		t.Fatalf("problems = %+v, want one unreachable/warning", fp.recorded)
	}
}

// One ICMP error is one row: the collector records icmp_failed and the caller
// must not add a poll_failed for the same error.
func TestReporterDedupesSharedCycle(t *testing.T) {
	fp := &problemStore{}
	tgt := models.Target{ID: "t3", Kind: models.KindSNMP}
	ctx := context.Background()
	rep := reporterFor(ctx, fp, tgt.ID)
	ctx = withReporter(ctx, rep)
	boom := errors.New("socket closed")

	_, err := collectDevice(ctx, tgt,
		func(context.Context, models.Target) ([]models.Metric, error) { return nil, boom },
		func(context.Context, models.Target) ([]models.Metric, error) { return nil, nil },
		reporterFor(ctx, fp, tgt.ID))
	if err == nil {
		t.Fatal("want icmp error to fail the poll")
	}
	if !rep.failed("icmp_failed") {
		t.Fatal("collector did not mark icmp_failed on the shared reporter")
	}
	// Mirror pollOne's guard.
	if !rep.failed("icmp_failed") && !rep.failed("enrich_failed") {
		rep.report(ctx, "poll_failed", "error", "Polling gagal", "")
	}
	if len(fp.recorded) != 1 || fp.recorded[0].Kind != "icmp_failed" {
		t.Fatalf("problems = %+v, want only icmp_failed", fp.recorded)
	}
}

// Nil reporter: tests and tooling poll without a problem log.
func TestReporterNilIsNoop(t *testing.T) {
	rep := reporterFor(context.Background(), fakeStore{}, "t4")
	if rep != nil {
		t.Fatal("plain store should yield a nil reporter")
	}
	rep.report(context.Background(), "poll_failed", "error", "x", "")
	rep.resolved(context.Background())
	if !rep.clean() {
		t.Fatal("nil reporter should read clean")
	}
}
