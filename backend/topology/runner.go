package topology

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"zentmonitor/models"
)

const initialScanDelay = 15 * time.Second

// Store is the persistence slice required by the topology discovery runner.
type Store interface {
	ListTargets(ctx context.Context) ([]models.Target, error)
	UpsertDeviceFingerprint(ctx context.Context, fp models.DeviceFingerprint) error
	ListDeviceFingerprints(ctx context.Context) ([]models.DeviceFingerprint, error)
	ReplaceDeviceInterfaces(ctx context.Context, targetID string, ifaces []models.DeviceInterface) error
	ListDeviceInterfaces(ctx context.Context, targetID string) ([]models.DeviceInterface, error)
	UpsertDiscoveredNeighbors(ctx context.Context, sourceTargetID string, obs []models.DiscoveredNeighbor, staleMisses int) error
	ListDiscoveredNeighbors(ctx context.Context, sourceTargetID string) ([]models.DiscoveredNeighbor, error)
	UpdateNeighborMatches(ctx context.Context, updates []models.NeighborMatchUpdate) error
	ReplaceAutoTopologyLinks(ctx context.Context, links []models.TopologyLink) error
	PruneStaleTopology(ctx context.Context, maxAge time.Duration) error
}

// ScanStatus reports progress and recent errors for the topology scanner.
type ScanStatus struct {
	Running    bool              `json:"running"`
	TargetID   string            `json:"target_id,omitempty"`
	Scanned    int               `json:"scanned"`
	Total      int               `json:"total"`
	StartedAt  *time.Time        `json:"started_at,omitempty"`
	FinishedAt *time.Time        `json:"finished_at,omitempty"`
	LastErrors map[string]string `json:"last_errors,omitempty"`
}

// Runner schedules periodic SNMP topology scans and coordinates on-demand
// single-flight scans.
type Runner struct {
	store       Store
	collector   Collector
	workers     int
	interval    time.Duration
	staleMisses int
	pruneAge    time.Duration
	log         *slog.Logger

	mu      sync.Mutex
	status  ScanStatus
	baseCtx context.Context
}

func NewRunner(store Store, collector Collector, workers int, interval time.Duration, staleMisses int, pruneAge time.Duration) *Runner {
	if workers < 1 {
		workers = 4
	}
	if interval <= 0 {
		interval = 30 * time.Minute
	}
	if staleMisses < 1 {
		staleMisses = 3
	}
	if pruneAge <= 0 {
		pruneAge = 7 * 24 * time.Hour
	}
	return &Runner{
		store:       store,
		collector:   collector,
		workers:     workers,
		interval:    interval,
		staleMisses: staleMisses,
		pruneAge:    pruneAge,
		log:         slog.Default(),
		status:      ScanStatus{LastErrors: map[string]string{}},
	}
}

// Run performs an initial delayed scan and then ticks every configured interval
// until ctx is cancelled.
func (r *Runner) Run(ctx context.Context) error {
	r.mu.Lock()
	r.baseCtx = ctx
	r.mu.Unlock()

	timer := time.NewTimer(initialScanDelay)
	select {
	case <-ctx.Done():
		timer.Stop()
		return ctx.Err()
	case <-timer.C:
	}

	r.startScan(ctx, "")

	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			r.startScan(ctx, "")
		}
	}
}

// TriggerScan launches a background scan if no scan is currently running.
func (r *Runner) TriggerScan(targetID string) (bool, ScanStatus) {
	r.mu.Lock()
	ctx := r.baseCtx
	r.mu.Unlock()
	if ctx == nil {
		ctx = context.Background()
	}
	return r.startScan(ctx, targetID)
}

// Status returns a snapshot copy of the current scan status.
func (r *Runner) Status() ScanStatus {
	r.mu.Lock()
	defer r.mu.Unlock()
	return cloneStatus(r.status)
}

func (r *Runner) startScan(ctx context.Context, targetID string) (bool, ScanStatus) {
	r.mu.Lock()
	if r.status.Running {
		snap := cloneStatus(r.status)
		r.mu.Unlock()
		return false, snap
	}
	now := time.Now()
	r.status = ScanStatus{
		Running:    true,
		TargetID:   targetID,
		StartedAt:  &now,
		LastErrors: map[string]string{},
	}
	snap := cloneStatus(r.status)
	r.mu.Unlock()

	go func() {
		if err := r.runOnce(ctx, targetID); err != nil && ctx.Err() == nil {
			r.log.Warn("topology scan failed", "target_id", targetID, "err", err)
		}
	}()
	return true, snap
}

func (r *Runner) runOnce(ctx context.Context, targetID string) error {
	defer func() {
		finished := time.Now()
		r.mu.Lock()
		r.status.Running = false
		r.status.FinishedAt = &finished
		r.mu.Unlock()
	}()

	allTargets, err := r.store.ListTargets(ctx)
	if err != nil {
		return err
	}
	var toScan []models.Target
	for _, t := range allTargets {
		if !t.Enabled || t.Kind != models.KindSNMP {
			continue
		}
		if targetID != "" && t.ID != targetID {
			continue
		}
		toScan = append(toScan, t)
	}

	r.mu.Lock()
	r.status.Total = len(toScan)
	r.mu.Unlock()

	jobs := make(chan models.Target)
	var wg sync.WaitGroup
	workers := r.workers
	if workers > len(toScan) && len(toScan) > 0 {
		workers = len(toScan)
	}
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for t := range jobs {
				r.scanOne(ctx, t)
			}
		}()
	}
	for _, t := range toScan {
		select {
		case <-ctx.Done():
			close(jobs)
			wg.Wait()
			return ctx.Err()
		case jobs <- t:
		}
	}
	close(jobs)
	wg.Wait()

	if ctx.Err() != nil {
		return ctx.Err()
	}

	fps, err := r.store.ListDeviceFingerprints(ctx)
	if err != nil {
		return err
	}
	ifaces, err := r.store.ListDeviceInterfaces(ctx, "")
	if err != nil {
		return err
	}
	neighbors, err := r.store.ListDiscoveredNeighbors(ctx, "")
	if err != nil {
		return err
	}

	corr := Correlate(allTargets, fps, ifaces, neighbors)
	if err := r.store.UpdateNeighborMatches(ctx, corr.MatchUpdates); err != nil {
		return err
	}
	if err := r.store.ReplaceAutoTopologyLinks(ctx, corr.Links); err != nil {
		return err
	}
	if err := r.store.PruneStaleTopology(ctx, r.pruneAge); err != nil {
		return err
	}
	return nil
}

func (r *Runner) scanOne(ctx context.Context, t models.Target) {
	sctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	out, err := r.collector.ScanTarget(sctx, t)
	if err != nil {
		if ctx.Err() == nil {
			_ = r.store.UpsertDeviceFingerprint(ctx, models.DeviceFingerprint{
				TargetID:  t.ID,
				LastError: err.Error(),
			})
			r.mu.Lock()
			r.status.LastErrors[t.ID] = err.Error()
			r.mu.Unlock()
		}
	} else {
		if err := r.store.UpsertDeviceFingerprint(ctx, out.Fingerprint); err != nil {
			r.log.Warn("topology upsert fingerprint failed", "target", t.ID, "err", err)
		}
		if err := r.store.ReplaceDeviceInterfaces(ctx, t.ID, out.Interfaces); err != nil {
			r.log.Warn("topology replace interfaces failed", "target", t.ID, "err", err)
		}
		if err := r.store.UpsertDiscoveredNeighbors(ctx, t.ID, out.Neighbors, r.staleMisses); err != nil {
			r.log.Warn("topology upsert neighbors failed", "target", t.ID, "err", err)
		}
	}

	r.mu.Lock()
	r.status.Scanned++
	r.mu.Unlock()
}

func cloneStatus(s ScanStatus) ScanStatus {
	out := s
	if s.StartedAt != nil {
		t := *s.StartedAt
		out.StartedAt = &t
	}
	if s.FinishedAt != nil {
		t := *s.FinishedAt
		out.FinishedAt = &t
	}
	if len(s.LastErrors) > 0 {
		out.LastErrors = make(map[string]string, len(s.LastErrors))
		for k, v := range s.LastErrors {
			out.LastErrors[k] = v
		}
	}
	return out
}
