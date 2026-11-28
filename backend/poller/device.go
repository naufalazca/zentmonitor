package poller

import (
	"context"
	"log/slog"

	"zentmonitor/models"
)

// collectFn is one collector step, injectable for tests.
type collectFn func(context.Context, models.Target) ([]models.Metric, error)

// hasUp reports whether the metrics contain icmp.up == 1.
func hasUp(ms []models.Metric) bool {
	for _, m := range ms {
		if m.Metric == "icmp.up" && m.Value == 1 {
			return true
		}
	}
	return false
}

// collectDevice composes the ICMP base layer with optional SNMP enrichment.
// SNMP only runs when the host answered ICMP; a dead host returns ICMP metrics
// (icmp.up=0) and is surfaced as down by the display layer.
func collectDevice(ctx context.Context, t models.Target, icmpFn, snmpFn collectFn) ([]models.Metric, error) {
	if t.Kind != models.KindSNMP {
		return icmpFn(ctx, t)
	}

	icmpMs, icmpErr := icmpFn(ctx, t)
	if !(icmpErr == nil && hasUp(icmpMs)) {
		if icmpErr != nil {
			slog.Warn("icmp layer failed", "target", t.ID, "err", icmpErr)
		} else {
			slog.Warn("icmp unreachable — skipping snmp", "target", t.ID)
		}
		if len(icmpMs) == 0 && icmpErr != nil {
			return nil, icmpErr
		}
		return icmpMs, nil
	}

	snmpMs, snmpErr := snmpFn(ctx, t)
	if snmpErr != nil {
		slog.Warn("snmp layer failed", "target", t.ID, "err", snmpErr)
	}

	merged := make([]models.Metric, 0, len(icmpMs)+len(snmpMs))
	merged = append(merged, icmpMs...)
	merged = append(merged, snmpMs...)

	if len(merged) == 0 && snmpErr != nil {
		return nil, snmpErr
	}
	return merged, nil
}

// deviceCollector is the composite collector registered for icmp and snmp kinds.
type deviceCollector struct{}

func (deviceCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	return collectDevice(ctx, t, icmpCollector{}.Collect, snmpCollector{}.Collect)
}
