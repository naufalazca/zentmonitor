package poller

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"zentmonitor/models"
)

// defaultIntervalSeconds is the poll cadence for targets that carry no explicit
// interval. It matches the targets.interval_seconds column default (migration
// 00025) and models.PollIntervalSeconds: five minutes for every device.
const defaultIntervalSeconds = models.PollIntervalSeconds

// Retry schedule for a failed poll inside the same interval window. With the
// default 10s timeout, retries land around minute 1, 2 and 3 of a 5-minute
// slot, so a brief outage does not leave an empty bucket. Never start a retry
// within retryMargin of the next regular slot.
const (
	maxPollRetries = 3
	retryDelay     = time.Minute
	retryMargin    = 5 * time.Second
	// warmupDelay schedules one extra poll right after a poll that found no
	// in-memory counter baseline (process start, fresh interface). Without it
	// the first poll after every deploy drops its octet samples and leaves a
	// 5-minute hole in the traffic chart; 20s is enough to read a second
	// counter sample inside the same bucket.
	warmupDelay = 20 * time.Second
	// startupSpread caps how long after boot the last target gets its first
	// poll; must stay well under the 300s bucket floor.
	startupSpread = 30 * time.Second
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
	inFlight   map[string]bool

	running      atomic.Bool
	lastPollUnix atomic.Int64
	intervalSecs atomic.Int64
}

type metricSample struct {
	value float64
	ts    time.Time
}

func New(store Store, workers int) *Poller {
	p := &Poller{
		store:      store,
		workers:    workers,
		log:        slog.Default(),
		collectors: collectors(store),
		reloadCh:   make(chan struct{}, 1),
		previous:   make(map[string]metricSample),
		inFlight:   make(map[string]bool),
	}
	p.intervalSecs.Store(defaultIntervalSeconds)
	return p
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
	p.running.Store(true)
	defer p.running.Store(false)

	targets, err := p.store.ListTargets(ctx)
	if err != nil {
		return err
	}
	tmap := make(map[string]models.Target)
	next := make(map[string]time.Time)
	now := time.Now()
	n := 0
	// Spread the first round over at most startupSpread so every target has
	// polled inside the same 5-minute bucket: spreading over a full interval
	// left late targets 7-8 minutes without a poll after a restart (empty
	// bucket on the chart). A couple of seconds of spacing is kept so walks
	// never start at the exact same instant.
	step := startupSpread / time.Duration(len(targets))
	if step <= 0 {
		step = time.Second
	}
	for _, t := range targets {
		if !t.Enabled {
			continue
		}
		t = normalize(t)
		tmap[t.ID] = t
		next[t.ID] = now.Add(time.Duration(n) * step)
		n++
	}
	p.trackInterval(tmap)

	retryAt := make(map[string]time.Time)
	retries := make(map[string]int)
	type pollJob struct {
		target  models.Target
		attempt int
	}
	type pollResult struct {
		id      string
		attempt int
		ok      bool
		warmup  bool
	}
	jobs := make(chan pollJob, p.workers*2)
	results := make(chan pollResult, p.workers)
	var wg sync.WaitGroup
	for i := 0; i < p.workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for job := range jobs {
				ok, warmup := p.pollOne(ctx, job.target)
				select {
				case results <- pollResult{id: job.target.ID, attempt: job.attempt, ok: ok, warmup: warmup}:
				case <-ctx.Done():
					return
				}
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
			for id := range retryAt {
				if _, ok := tmap[id]; !ok {
					delete(retryAt, id)
					delete(retries, id)
				}
			}
		case res := <-results:
			if res.ok {
				delete(retryAt, res.id)
				delete(retries, res.id)
				if res.warmup {
					retryAt[res.id] = time.Now().Add(warmupDelay)
					retries[res.id] = 0
					p.log.Info("scheduling baseline warm-up poll", "target", res.id, "in", warmupDelay.String())
				}
				continue
			}
			if _, ok := tmap[res.id]; !ok {
				delete(retryAt, res.id)
				delete(retries, res.id)
				continue
			}
			if when, retry := retryBackoff(res.attempt, time.Now(), next[res.id]); retry {
				retryAt[res.id] = when
				retries[res.id] = res.attempt + 1
				p.log.Info("scheduling poll retry", "target", res.id, "attempt", res.attempt+1, "at", when.Format(time.RFC3339))
			} else {
				delete(retryAt, res.id)
				delete(retries, res.id)
			}
		case <-ticker.C:
			tickNow := time.Now()
			for id, t := range tmap {
				p.mu.Lock()
				busy := p.inFlight[id]
				p.mu.Unlock()
				if busy {
					// A slow poll (long SNMP walk) is still running; a second
					// concurrent poll would double-sample and break rate
					// deltas. Skip this tick; next[id] was not advanced, so
					// the target is retried on the next 1s tick.
					continue
				}
				if when, ok := retryAt[id]; ok && !when.After(tickNow) && when.Before(next[id]) {
					delete(retryAt, id)
					attempt := retries[id]
					p.mu.Lock()
					p.inFlight[id] = true
					p.mu.Unlock()
					retryTarget := t
					// Keep the retry inside the slot: never let it run past
					// the next regular poll.
					if remain := int(time.Until(next[id]).Seconds()) - int(retryMargin.Seconds()); remain >= 5 && retryTarget.TimeoutSeconds > remain {
						retryTarget.TimeoutSeconds = remain
					}
					select {
					case jobs <- pollJob{target: retryTarget, attempt: attempt}:
					case <-ctx.Done():
						return ctx.Err()
					}
					continue
				}
				if next[id].After(tickNow) {
					continue
				}
				delete(retryAt, id)
				delete(retries, id)
				next[id] = tickNow.Add(time.Duration(t.IntervalSeconds) * time.Second)
				p.mu.Lock()
				p.inFlight[id] = true
				p.mu.Unlock()
				select {
				case jobs <- pollJob{target: t, attempt: 0}:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
		}
	}
}

// retryBackoff reports when a failed poll (attempt 0 = regular slot) should be
// retried, or false when the retry budget is spent or the next regular slot
// is too close to finish the retry cleanly.
func retryBackoff(attempt int, now, regularAt time.Time) (time.Time, bool) {
	if attempt >= maxPollRetries {
		return time.Time{}, false
	}
	when := now.Add(retryDelay)
	if !when.Before(regularAt.Add(-retryMargin)) {
		return time.Time{}, false
	}
	return when, true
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
			next[t.ID] = now.Add(time.Duration(len(next)) * time.Second)
		}
	}
	for id := range tmap {
		if !seen[id] {
			delete(tmap, id)
			delete(next, id)
			// A disabled/removed target stops polling, so nothing will ever
			// observe its recovery; close its open problems now instead of
			// leaving them "Terbuka" forever.
			reporterFor(ctx, p.store, id).resolved(ctx)
		}
	}
	p.mu.Lock()
	prunePrevious(p.previous, active)
	p.mu.Unlock()
	p.trackInterval(tmap)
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

// pollOne runs one poll; the second result reports that octet samples were
// dropped for lack of a counter baseline (caller schedules a warm-up poll).
func (p *Poller) pollOne(ctx context.Context, t models.Target) (bool, bool) {
	defer func() {
		p.mu.Lock()
		delete(p.inFlight, t.ID)
		p.mu.Unlock()
	}()
	rep := reporterFor(ctx, p.store, t.ID)
	ctx = withReporter(ctx, rep)
	c, ok := p.collectors[t.Kind]
	if !ok {
		p.log.Warn("no collector for kind", "kind", t.Kind, "target", t.ID)
		rep.report(ctx, "no_collector", "error", "Tidak ada collector untuk kind "+string(t.Kind), "")
		return false, false
	}
	cctx, cancel := context.WithTimeout(ctx, time.Duration(t.TimeoutSeconds)*time.Second)
	defer cancel()

	// Stamp the sample with the time the poll STARTED: the counters are read
	// during Collect, which can walk for tens of seconds, so dating the sample
	// at the end shrinks the delta and inflates the derived rate.
	start := time.Now()
	ms, err := c.Collect(cctx, t)
	if err != nil {
		if ctx.Err() != nil {
			// Shutdown artefact: the process is exiting, so the walk was
			// cancelled mid-flight. Not a device problem; do not alarm.
			return false, false
		}
		p.log.Warn("poll failed", "target", t.ID, "kind", t.Kind, "err", err)
		// The collector may have reported a more specific kind (icmp_failed)
		// for the same failure; do not double-log it.
		if !rep.failed("icmp_failed") && !rep.failed("enrich_failed") {
			rep.report(ctx, "poll_failed", "error", "Polling gagal: "+err.Error(), err.Error())
		}
		return false, false
	}
	now := start
	baselineGap := false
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
				if !exists {
					baselineGap = true
				}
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
		if ctx.Err() != nil {
			// Shutdown artefact: parent ctx died with the process, the insert
			// was cancelled, not failed. Reporting it would fake a critical
			// problem on every deploy.
			return false, false
		}
		p.log.Warn("insert metrics failed", "target", t.ID, "err", err)
		rep.report(ctx, "store_failed", "critical", "Gagal menyimpan metrik: "+err.Error(), err.Error())
		return false, false
	}
	if rep.clean() {
		rep.resolved(ctx)
	}
	p.lastPollUnix.Store(time.Now().UnixNano())
	return true, baselineGap
}

// trackInterval records the fastest active target interval so health can judge
// staleness. No active targets keeps the documented 300s default.
func (p *Poller) trackInterval(tmap map[string]models.Target) {
	min := 0
	for _, t := range tmap {
		if min == 0 || t.IntervalSeconds < min {
			min = t.IntervalSeconds
		}
	}
	if min <= 0 {
		min = defaultIntervalSeconds
	}
	p.intervalSecs.Store(int64(min))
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
	t.IntervalSeconds = defaultIntervalSeconds
	if t.TimeoutSeconds <= 0 {
		t.TimeoutSeconds = models.PollTimeoutSeconds
	}
	return t
}

type PollerHealth struct {
	Running         bool       `json:"running"`
	Workers         int        `json:"workers"`
	LastPollAt      *time.Time `json:"last_poll_at"`
	IntervalSeconds int        `json:"interval_seconds"`
	Healthy         bool       `json:"healthy"`
}

// Health reports scheduler liveness and freshness of the last completed poll.
// A fresh install with no finished poll yet reads as unhealthy on purpose.
func (p *Poller) Health(now time.Time) PollerHealth {
	interval := int(p.intervalSecs.Load())
	if interval <= 0 {
		interval = defaultIntervalSeconds
	}
	h := PollerHealth{
		Running:         p.running.Load(),
		Workers:         p.workers,
		IntervalSeconds: interval,
	}
	if nanos := p.lastPollUnix.Load(); nanos != 0 {
		t := time.Unix(0, nanos)
		h.LastPollAt = &t
		threshold := time.Duration(2*interval) * time.Second
		if threshold < 2*time.Minute {
			threshold = 2 * time.Minute
		}
		h.Healthy = h.Running && now.Sub(t) <= threshold
	}
	return h
}
