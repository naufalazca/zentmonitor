package poller

import (
	"context"
	"encoding/json"
	"fmt"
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

	ms, err := runPing(ctx, cfg, cfg.Privileged)
	if err != nil && !cfg.Privileged {
		// Windows has no unprivileged ICMP datagram socket, so the default
		// mode fails with EPROTONOSUPPORT. Retry once with a raw socket.
		if ms2, rerr := runPing(ctx, cfg, true); rerr == nil {
			return ms2, nil
		}
	}
	return ms, err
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
	pinger.Timeout = pingTimeout(ctx, cfg.Count)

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
		{Metric: "icmp.sent", Value: float64(stats.PacketsSent)},
		{Metric: "icmp.recv", Value: float64(stats.PacketsRecv)},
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
