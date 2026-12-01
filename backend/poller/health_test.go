package poller

import (
	"testing"
	"time"

	"zentmonitor/models"
)

func TestHealth(t *testing.T) {
	now := time.Unix(10_000, 0)
	p := New(nil, 4)

	if h := p.Health(now); h.Healthy || h.Running {
		t.Fatalf("fresh poller should be unhealthy and not running: %+v", h)
	}

	p.running.Store(true)
	p.intervalSecs.Store(60)
	if h := p.Health(now); h.Healthy {
		t.Fatal("no completed poll yet must stay degraded")
	}

	// Default threshold is 2 minutes even for fast targets.
	p.lastPollUnix.Store(now.Add(-90 * time.Second).UnixNano())
	if h := p.Health(now); !h.Healthy {
		t.Fatalf("poll 90s ago with default 60s interval should be healthy: %+v", h)
	}

	p.intervalSecs.Store(5)
	p.lastPollUnix.Store(now.Add(-3 * time.Minute).UnixNano())
	if h := p.Health(now); h.Healthy {
		t.Fatalf("5s interval: 3m without a poll must be stale: %+v", h)
	}

	p.lastPollUnix.Store(now.Add(-30 * time.Second).UnixNano())
	if h := p.Health(now); !h.Healthy || h.LastPollAt == nil || h.IntervalSeconds != 5 || h.Workers != 4 {
		t.Fatalf("unexpected healthy snapshot: %+v", h)
	}

	p.running.Store(false)
	if h := p.Health(now); h.Healthy {
		t.Fatal("stopped poller must never be healthy")
	}
}

func TestTrackInterval(t *testing.T) {
	p := New(nil, 1)
	p.trackInterval(map[string]models.Target{
		"a": {IntervalSeconds: 120},
		"b": {IntervalSeconds: 15},
	})
	if got := p.intervalSecs.Load(); got != 15 {
		t.Fatalf("interval=%d want 15 (fastest active target)", got)
	}
	p.trackInterval(map[string]models.Target{})
	if got := p.intervalSecs.Load(); got != defaultIntervalSeconds {
		t.Fatalf("interval=%d want %d default with no targets", got, defaultIntervalSeconds)
	}
}
