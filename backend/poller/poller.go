package poller

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"zentmonitor/models"
)

// Store is the slice of persistence the engine needs.
type Store interface {
	ListTargets(ctx context.Context) ([]models.Target, error)
	InsertMetrics(ctx context.Context, metrics []models.Metric) error
}

// Poller schedules enabled targets across a fixed worker pool. The schedule
// lives in-memory; call Reload after target CRUD so changes apply without a
// restart.
type Poller struct {
	store      Store
	workers    int
	log        *slog.Logger
	collectors map[models.Kind]Collector
	reloadCh   chan struct{}
}

func New(store Store, workers int) *Poller {
	return &Poller{
		store:      store,
		workers:    workers,
		log:        slog.Default(),
		collectors: collectors(),
		reloadCh:   make(chan struct{}, 1),
	}
}

// Reload asks the running engine to re-read targets. Non-blocking and coalesced.
func (p *Poller) Reload() {
	select {
	case p.reloadCh <- struct{}{}:
	default:
	}
}

// Run blocks until ctx is cancelled.
func (p *Poller) Run(ctx context.Context) error {
	targets, err := p.store.ListTargets(ctx)
	if err != nil {
		return err
	}
	tmap := make(map[string]models.Target)
	next := make(map[string]time.Time)
	now := time.Now()
	for _, t := range targets {
		if !t.Enabled {
			continue
		}
		t = normalize(t)
		tmap[t.ID] = t
		next[t.ID] = now
	}

	jobs := make(chan models.Target, p.workers*2)
	var wg sync.WaitGroup
	for i := 0; i < p.workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for t := range jobs {
				p.pollOne(ctx, t)
			}
		}()
	}
	defer func() {
		close(jobs)
		wg.Wait()
	}()

	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-p.reloadCh:
			if err := p.reload(ctx, tmap, next); err != nil {
				p.log.Error("poller reload failed", "err", err)
			}
		case <-ticker.C:
			tickNow := time.Now()
			for id, t := range tmap {
				if next[id].After(tickNow) {
					continue
				}
				next[id] = tickNow.Add(time.Duration(t.IntervalSeconds) * time.Second)
				select {
				case jobs <- t:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
		}
	}
}

func (p *Poller) reload(ctx context.Context, tmap map[string]models.Target, next map[string]time.Time) error {
	targets, err := p.store.ListTargets(ctx)
	if err != nil {
		return err
	}
	seen := make(map[string]bool, len(targets))
	now := time.Now()
	for _, t := range targets {
		if !t.Enabled {
			continue
		}
		seen[t.ID] = true
		tmap[t.ID] = normalize(t)
		if _, ok := next[t.ID]; !ok {
			next[t.ID] = now
		}
	}
	for id := range tmap {
		if !seen[id] {
			delete(tmap, id)
			delete(next, id)
		}
	}
	return nil
}

func (p *Poller) pollOne(ctx context.Context, t models.Target) {
	c, ok := p.collectors[t.Kind]
	if !ok {
		p.log.Warn("no collector for kind", "kind", t.Kind, "target", t.ID)
		return
	}
	cctx, cancel := context.WithTimeout(ctx, time.Duration(t.TimeoutSeconds)*time.Second)
	defer cancel()

	ms, err := c.Collect(cctx, t)
	if err != nil {
		p.log.Warn("poll failed", "target", t.ID, "kind", t.Kind, "err", err)
		return
	}
	now := time.Now()
	for i := range ms {
		ms[i].TargetID = t.ID
		if ms[i].TS.IsZero() {
			ms[i].TS = now
		}
	}
	// Insert on its own deadline: a slow collector must not starve the write,
	// otherwise the reused cctx is already expired and every insert fails.
	ictx, icancel := context.WithTimeout(ctx, 30*time.Second)
	defer icancel()
	if err := p.store.InsertMetrics(ictx, ms); err != nil {
		p.log.Warn("insert metrics failed", "target", t.ID, "err", err)
	}
}

func normalize(t models.Target) models.Target {
	if t.IntervalSeconds <= 0 {
		t.IntervalSeconds = 60
	}
	if t.TimeoutSeconds <= 0 {
		t.TimeoutSeconds = 10
	}
	return t
}
