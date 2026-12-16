package poller

import (
	"encoding/json"
	"testing"
	"time"

	"zentmonitor/models"
)

// The default poll cadence must match the column default (migration 00020); a
// drift here silently desyncs health staleness from the real schedule.
func TestDefaultInterval(t *testing.T) {
	if got := normalize(models.Target{}).IntervalSeconds; got != models.PollIntervalSeconds {
		t.Fatalf("normalize default interval = %d, want %d", got, models.PollIntervalSeconds)
	}
	p := New(nil, 1)
	if got := p.intervalSecs.Load(); got != models.PollIntervalSeconds {
		t.Fatalf("New intervalSecs = %d, want %d", got, models.PollIntervalSeconds)
	}
	if got := p.Health(time.Now()).IntervalSeconds; got != models.PollIntervalSeconds {
		t.Fatalf("Health interval = %d, want %d", got, models.PollIntervalSeconds)
	}
}

func TestOctetRate(t *testing.T) {
	base := time.Unix(1000, 0)
	tp := metricSample{value: 8000, ts: base}
	cases := []struct {
		name     string
		prev     metricSample
		exists   bool
		raw      float64
		ts       time.Time
		wantRate float64
		wantOK   bool
	}{
		{"first poll", metricSample{}, false, 8000, base, 0, false},
		{"stale ts", tp, true, 9000, base, 0, false},
		{"counter reset", tp, true, 100, base.Add(time.Second), 0, false},
		{"normal", tp, true, 9000, base.Add(time.Second), 8000, true},
	}
	for _, c := range cases {
		rate, ok := octetRate(c.prev, c.exists, c.raw, c.ts)
		if ok != c.wantOK || (ok && rate != c.wantRate) {
			t.Fatalf("%s: got (%v,%v) want (%v,%v)", c.name, rate, ok, c.wantRate, c.wantOK)
		}
	}
}

func TestPrunePrevious(t *testing.T) {
	previous := map[string]metricSample{
		"t1:ifInOctets:1":  {},
		"t1:ifOutOctets:1": {},
		"t1:ifInOctets:9":  {},
		"t2:ifInOctets:1":  {},
		"bad-key":          {},
	}
	active := map[string]models.Target{
		"t1": {ID: "t1", Kind: models.KindSNMP, Config: json.RawMessage(`{"interfaces":["1"]}`)},
		// t2 removed entirely
	}
	prunePrevious(previous, active)
	if _, ok := previous["t1:ifInOctets:1"]; !ok {
		t.Fatal("allowed interface baseline should survive")
	}
	if _, ok := previous["t1:ifOutOctets:1"]; !ok {
		t.Fatal("allowed interface baseline should survive for every counter")
	}
	if _, ok := previous["t1:ifInOctets:9"]; ok {
		t.Fatal("interface outside the allowlist should be pruned")
	}
	if _, ok := previous["t2:ifInOctets:1"]; ok {
		t.Fatal("baselines of removed targets should be pruned")
	}
	if _, ok := previous["bad-key"]; ok {
		t.Fatal("malformed keys should be pruned")
	}
}

func TestTargetInterfaceAllowlist(t *testing.T) {
	snmp := models.Target{Kind: models.KindSNMP, Config: json.RawMessage(`{"interfaces":["3"]}`)}
	if sel := targetInterfaceAllowlist(snmp); !sel["3"] || sel["4"] {
		t.Fatalf("allowlist mismatch: %v", sel)
	}
	empty := models.Target{Kind: models.KindSNMP, Config: json.RawMessage(`{"interfaces":[]}`)}
	if sel := targetInterfaceAllowlist(empty); len(sel) != 0 {
		t.Fatalf("empty allowlist should select nothing, got %v", sel)
	}
	icmp := models.Target{Kind: models.KindICMP, Config: json.RawMessage(`{"host":"1.1.1.1"}`)}
	if sel := targetInterfaceAllowlist(icmp); sel != nil {
		t.Fatalf("non-snmp targets have no interface allowlist, got %v", sel)
	}
}

func TestRetryBackoff(t *testing.T) {
	now := time.Unix(1000, 0)
	regular := now.Add(5 * time.Minute)

	// Failures in minute 0, 1 and 2 schedule retries a minute later.
	for attempt, offset := range map[int]time.Duration{0: time.Minute, 1: time.Minute, 2: time.Minute} {
		got, ok := retryBackoff(attempt, now, regular)
		if !ok || !got.Equal(now.Add(offset)) {
			t.Fatalf("attempt %d: got (%v,%v), want retry at +%v", attempt, got, ok, offset)
		}
	}
	// Budget exhausted after maxPollRetries.
	if _, ok := retryBackoff(maxPollRetries, now, regular); ok {
		t.Fatal("exhausted retry budget must not schedule another retry")
	}
	// Too close to the next regular slot.
	late := regular.Add(-retryMargin - time.Second)
	if _, ok := retryBackoff(0, late, regular); ok {
		t.Fatal("retry that cannot finish before the next slot must be skipped")
	}
}
