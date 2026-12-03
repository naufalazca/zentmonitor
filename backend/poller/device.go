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

// collectDevice composes the ICMP base layer with optional enrichment (SNMP
// metrics, or a script's own output). The enrich layer only runs when the host
// answered ICMP; a dead host returns ICMP metrics (icmp.up=0) and is surfaced
// as down by the display layer.
//
// Poll shapes: ICMP pings only; SNMP pings then enriches; script pings its
// credential host then enriches — unless it has no credential, in which case
// there is no host to ping and it runs script-only.
func collectDevice(ctx context.Context, t models.Target, icmpFn, enrichFn collectFn) ([]models.Metric, error) {
	if t.Kind == models.KindICMP {
		return icmpFn(ctx, t)
	}
	if !wantsIcmpGate(t) {
		return enrichFn(ctx, t)
	}

	icmpMs, icmpErr := icmpFn(ctx, t)
	if !(icmpErr == nil && hasUp(icmpMs)) {
		if icmpErr != nil {
			slog.Warn("icmp layer failed", "target", t.ID, "err", icmpErr)
		} else {
			slog.Warn("host unreachable — skipping enrichment", "target", t.ID, "kind", t.Kind)
		}
		if len(icmpMs) == 0 && icmpErr != nil {
			return nil, icmpErr
		}
		return icmpMs, nil
	}

	enrichMs, enrichErr := enrichFn(ctx, t)
	if enrichErr != nil {
		slog.Warn("enrichment layer failed", "target", t.ID, "kind", t.Kind, "err", enrichErr)
	}

	merged := make([]models.Metric, 0, len(icmpMs)+len(enrichMs))
	merged = append(merged, icmpMs...)
	merged = append(merged, enrichMs...)

	if len(merged) == 0 && enrichErr != nil {
		return nil, enrichErr
	}
	return merged, nil
}

// wantsIcmpGate reports whether the kind pings through the ICMP base layer
// before enriching. Script targets with a credential get the same gate as
// SNMP: their credential host is pinged and the script only runs when it
// answers. A script without a credential has no host to ping.
func wantsIcmpGate(t models.Target) bool {
	if t.Kind == models.KindScript {
		return t.CredentialHost != ""
	}
	return t.Kind == models.KindSNMP
}

// deviceCollector is the composite collector registered for icmp, snmp, and
// script kinds. Script targets need the store to resolve their credential.
type deviceCollector struct {
	store Store
}

func (c deviceCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	return collectDevice(ctx, t, icmpCollector{}.Collect, c.enricher(t.Kind).Collect)
}

// enricher picks the enrichment layer by kind: script targets run their script
// (SNMP targets get snmpCollector).
func (c deviceCollector) enricher(kind models.Kind) Collector {
	if kind == models.KindScript {
		return scriptCollector{store: c.store}
	}
	return snmpCollector{}
}
