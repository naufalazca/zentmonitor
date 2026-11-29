package poller

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"zentmonitor/models"
)

// Store is the slice of persistence the engine needs.
type Store interface {
	ListTargets(ctx context.Context) ([]models.Target, error)
	InsertMetrics(ctx context.Context, metrics []models.Metric) error
	GetOLTCredential(ctx context.Context, id string) (models.OLTCredential, error)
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
	mu         sync.Mutex
	previous   map[string]metricSample
}

type metricSample struct {
	value float64
	ts    time.Time
}

func New(store Store, workers int) *Poller {
	return &Poller{
		store:      store,
		workers:    workers,
		log:        slog.Default(),
		collectors: collectors(store),
		reloadCh:   make(chan struct{}, 1),
		previous:   make(map[string]metricSample),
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
	active := make(map[string]models.Target, len(targets))
	now := time.Now()
	for _, t := range targets {
		if !t.Enabled {
			continue
		}
		seen[t.ID] = true
		t = normalize(t)
		tmap[t.ID] = t
		active[t.ID] = t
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
	p.mu.Lock()
	prunePrevious(p.previous, active)
	p.mu.Unlock()
	return nil
}

// prunePrevious drops rate baselines for targets that are gone or disabled, and
// for interface series that left the allowlist. Without this, re-enabling an
// interface divides by a stale sample and reports a bogus spike instead of
// starting from a clean zero sample.
func prunePrevious(previous map[string]metricSample, active map[string]models.Target) {
	for key := range previous {
		// key = targetID:metric:ifIndex; target IDs never contain ':'.
		parts := strings.SplitN(key, ":", 3)
		if len(parts) < 3 {
			delete(previous, key)
			continue
		}
		t, ok := active[parts[0]]
		if !ok {
			delete(previous, key)
			continue
		}
		if !targetInterfaceAllowlist(t)[parts[2]] {
			delete(previous, key)
		}
	}
}

// octetRate turns two cumulative octet samples into a bit/s rate. ok=false when
// no trustworthy rate exists (missing baseline, stale/overlapping timestamp, or
// a counter reset); callers drop those instead of emitting a fake 0.
func octetRate(previous metricSample, exists bool, raw float64, ts time.Time) (float64, bool) {
	if !exists || !ts.After(previous.ts) || raw < previous.value {
		return 0, false
	}
	seconds := ts.Sub(previous.ts).Seconds()
	if seconds <= 0 {
		return 0, false
	}
	return (raw - previous.value) / seconds * 8, true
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
	rates := ms[:0]
	for _, m := range ms {
		m.TargetID = t.ID
		if m.TS.IsZero() {
			m.TS = now
		}
		if m.Metric == "ifInOctets" || m.Metric == "ifOutOctets" {
			key := t.ID + ":" + m.Metric + ":" + fmt.Sprint(m.Labels["ifIndex"])
			raw := m.Value
			p.mu.Lock()
			previous, exists := p.previous[key]
			// Advance the baseline on any forward sample so counter resets and
			// first polls recover next tick. A non-advancing timestamp is stale
			// (overlapping poll) and must not clobber the newer baseline.
			if !exists || m.TS.After(previous.ts) {
				p.previous[key] = metricSample{value: raw, ts: m.TS}
			}
			p.mu.Unlock()
			// No usable baseline (first poll, reset, stale ts): drop the sample
			// instead of persisting a fabricated 0 bps that reads as a real dip.
			rate, ok := octetRate(previous, exists, raw, m.TS)
			if !ok {
				continue
			}
			m.Value = rate
		}
		rates = append(rates, m)
	}
	// Insert on its own deadline: a slow collector must not starve the write,
	// otherwise the reused cctx is already expired and every insert fails.
	ictx, icancel := context.WithTimeout(ctx, 30*time.Second)
	defer icancel()
	if err := p.store.InsertMetrics(ictx, rates); err != nil {
		p.log.Warn("insert metrics failed", "target", t.ID, "err", err)
	}
}

// targetInterfaceAllowlist returns the ifIndex allowlist of a target config.
// Non-SNMP targets and unparsable configs yield nil, which prunes every
// baseline for that target (safe: the next sample starts from zero).
func targetInterfaceAllowlist(t models.Target) map[string]bool {
	if t.Kind != models.KindSNMP {
		return nil
	}
	var cfg snmpConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		return nil
	}
	return interfaceSelector(cfg.Interfaces)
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
