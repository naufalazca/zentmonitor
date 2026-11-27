package poller

import (
	"context"
	"encoding/json"
	"fmt"

	probing "github.com/prometheus-community/pro-bing"

	"zentmonitor/models"
)

type icmpConfig struct {
	Host  string `json:"host"`
	Count int    `json:"count"`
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

	pinger, err := probing.NewPinger(cfg.Host)
	if err != nil {
		return nil, err
	}
	pinger.Count = cfg.Count
	pinger.SetPrivileged(false) // unprivileged UDP mode; no raw socket / CAP_NET_RAW needed
	pinger.Timeout = 0          // rely on ctx deadline

	if err := pinger.RunWithContext(ctx); err != nil {
		return nil, err
	}
	stats := pinger.Statistics()

	return []models.Metric{
		{Metric: "icmp.rtt_ms", Value: float64(stats.AvgRtt) / 1e6},
		{Metric: "icmp.loss_pct", Value: stats.PacketLoss},
	}, nil
}
