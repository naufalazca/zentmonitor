package poller

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	probing "github.com/prometheus-community/pro-bing"

	"zentmonitor/models"
)

// minPingSize is the smallest payload pro-bing accepts (timestamp + tracker).
const minPingSize = 24

type icmpConfig struct {
	Host       string `json:"host"`
	Count      int    `json:"count"`
	Size       int    `json:"size"`
	Privileged bool   `json:"privileged"`
	IPv6       bool   `json:"ipv6"`
	Source     string `json:"source"`
	TTL        int    `json:"ttl"`
}

type icmpCollector struct{}

func (icmpCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	var cfg icmpConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		return nil, fmt.Errorf("icmp config: %w", err)
	}
	if cfg.Host == "" {
		// Script targets carry no host in config; their polled host is the
		// credential's, joined at read time.
		cfg.Host = t.CredentialHost
	}
	if cfg.Host == "" {
		return nil, fmt.Errorf("icmp config: host required")
	}
	if cfg.Count <= 0 {
		cfg.Count = 4
	}
	if cfg.Size <= 0 {
		cfg.Size = 56
	}
	if cfg.Size < minPingSize {
		cfg.Size = 56 // ponytail: pro-bing rejects <24-byte payloads; easiest is reset to default
	}

	// A 4-packet round reads 100% loss from a single burst on the path, and the
	// availability walker turns one up=0 sample into a full one-minute downtime
	// span. Retry once before declaring the host down: a blip stops becoming an
	// incident, a real outage just costs one extra round.
	//
	// Do not reserve time for the retry by shortening the first round — a short
	// timeout_seconds would then cut the first round mid-flight and report a
	// healthy host as down. Retry only when the pointer still has room to send.
	ms, err := runPing(ctx, cfg, cfg.Privileged)
	if err != nil && !cfg.Privileged {
		// Windows has no unprivileged ICMP datagram socket, so the default
		// mode fails with EPROTONOSUPPORT. Retry once with a raw socket.
		if ms2, rerr := runPing(ctx, cfg, true); rerr == nil {
			return ms2, nil
		}
	}
	if err == nil && allLost(ms) {
		// The retry only asks "was that a total blackout or a blip?" — one reply
		// is enough, so 2 packets instead of 4 keeps it inside the deadline.
		// With count=4 and timeout_seconds=10 the first round ends at ~5s (cap
		// above), leaving room for 3s of retry.
		rcfg := cfg
		if rcfg.Count > 2 {
			rcfg.Count = 2
		}
		if timeLeft(ctx, rcfg.Count) {
			ms2, rerr := runPing(ctx, rcfg, rcfg.Privileged)
			if rerr == nil {
				slog.Warn("icmp 100% loss — retried once", "host", cfg.Host,
					"retry_packets", rcfg.Count, "second_round_up", !allLost(ms2))
				return ms2, nil
			}
		}
	}
	return ms, err
}

// timeLeft reports whether ctx has room for one more full round (one packet per
// second plus a second of slack). A retry that cannot finish would read 0 replies
// from every host and turn a blip into a false outage.
func timeLeft(ctx context.Context, count int) bool {
	dead, ok := ctx.Deadline()
	if !ok {
		return true
	}
	return time.Until(dead) > time.Duration(count+1)*time.Second
}

// allLost reports whether the round returned metrics with icmp.up == 0 — i.e.
// zero replies out of cfg.Count packets. Only that case is worth retrying: a
// partial loss (25/50/75%) already counted as up, and retrying it would burn a
// second round without changing the verdict.
func allLost(ms []models.Metric) bool {
	for _, m := range ms {
		if m.Metric == "icmp.up" {
			return m.Value == 0
		}
	}
	return false
}

// runPing executes one ping round with the given privilege mode.
func runPing(ctx context.Context, cfg icmpConfig, privileged bool) ([]models.Metric, error) {
	pinger, err := probing.NewPinger(cfg.Host)
	if err != nil {
		return nil, err
	}
	pinger.Count = cfg.Count
	pinger.Size = cfg.Size
	pinger.SetPrivileged(privileged)
	if cfg.IPv6 {
		pinger.SetNetwork("ip6")
	}
	if cfg.Source != "" {
		pinger.Source = cfg.Source
	}
	if cfg.TTL > 0 {
		pinger.TTL = cfg.TTL
	}

	// Count packets are sent one per second. Give the pinger its own timeout
	// strictly inside the ctx deadline so a dead host finishes with stats
	// (loss=100) instead of hitting the ctx and returning an error.
	//
	// Cap it at count+1s as well: a fully-dead host otherwise waits the whole
	// deadline for replies that will never come, leaving no room for the retry
	// in collect(). count+1 covers the send phase (last packet at count-1s) with
	// a second of slack; a healthy host answers in milliseconds and returns as
	// soon as all replies arrive, so the cap only changes the dead-host path.
	pinger.Timeout = min(pingTimeout(ctx, cfg.Count), time.Duration(cfg.Count+1)*time.Second)

	if err := pinger.RunWithContext(ctx); err != nil {
		return nil, err
	}
	return pingMetrics(pinger.Statistics()), nil
}

func pingMetrics(stats *probing.Statistics) []models.Metric {
	var avg, min, max, stddev float64
	if stats.PacketsRecv > 0 {
		avg = float64(stats.AvgRtt) / 1e6
		min = float64(stats.MinRtt) / 1e6
		max = float64(stats.MaxRtt) / 1e6
		stddev = float64(stats.StdDevRtt) / 1e6
	}
	up := 0.0
	if stats.PacketsRecv > 0 {
		up = 1
	}

	return []models.Metric{
		{Metric: "icmp.rtt_avg_ms", Value: avg},
		{Metric: "icmp.rtt_min_ms", Value: min},
		{Metric: "icmp.rtt_max_ms", Value: max},
		{Metric: "icmp.rtt_stddev_ms", Value: stddev},
		{Metric: "icmp.jitter_ms", Value: jitter(stats.Rtts)},
		{Metric: "icmp.loss_pct", Value: stats.PacketLoss},
		{Metric: "icmp.up", Value: up},
	}
}

// pingTimeout returns a duration that fits inside the ctx deadline (minus a
// small margin) so pinger.Timeout fires before the ctx cancels. Falls back to
// a count-based default when the ctx has no deadline.
func pingTimeout(ctx context.Context, count int) time.Duration {
	if dead, ok := ctx.Deadline(); ok {
		rem := time.Until(dead) - 500*time.Millisecond
		if rem <= 0 {
			rem = time.Until(dead) / 2
		}
		if rem > 0 {
			return rem
		}
	}
	return time.Duration(count+1) * time.Second
}

// jitter is the mean absolute delta between consecutive RTT samples, in ms.
// Returns 0 for fewer than two samples.
func jitter(rtts []time.Duration) float64 {
	if len(rtts) < 2 {
		return 0
	}
	var sum time.Duration
	for i := 1; i < len(rtts); i++ {
		d := rtts[i] - rtts[i-1]
		if d < 0 {
			d = -d
		}
		sum += d
	}
	return float64(sum) / float64(len(rtts)-1) / 1e6
}
