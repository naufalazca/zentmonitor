package poller

import (
	"context"
	"errors"
	"log/slog"
	"sync"

	"zentmonitor/models"
)

// collectFn is one collector step, injectable for tests.
type collectFn func(context.Context, models.Target) ([]models.Metric, error)

// collectDevice composes the ICMP base layer with optional SNMP enrichment.
// Every host-based target always pings; SNMP runs in addition for snmp targets
// and its failure never blocks ICMP metrics. Errors only surface when nothing
// was produced at all.
func collectDevice(ctx context.Context, t models.Target, icmpFn, snmpFn collectFn) ([]models.Metric, error) {
	if t.Kind != models.KindSNMP {
		return icmpFn(ctx, t)
	}

	var (
		wg               sync.WaitGroup
		icmpMs, snmpMs   []models.Metric
		icmpErr, snmpErr error
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		icmpMs, icmpErr = icmpFn(ctx, t)
	}()
	go func() {
		defer wg.Done()
		snmpMs, snmpErr = snmpFn(ctx, t)
	}()
	wg.Wait()

	if icmpErr != nil {
		slog.Warn("icmp layer failed", "target", t.ID, "err", icmpErr)
	}
	if snmpErr != nil {
		slog.Warn("snmp layer failed", "target", t.ID, "err", snmpErr)
	}

	merged := make([]models.Metric, 0, len(icmpMs)+len(snmpMs))
	merged = append(merged, icmpMs...)
	merged = append(merged, snmpMs...)

	if len(merged) == 0 && (icmpErr != nil || snmpErr != nil) {
		return nil, errors.Join(icmpErr, snmpErr)
	}
	return merged, nil
}

// deviceCollector is the composite collector registered for icmp and snmp kinds.
type deviceCollector struct{}

func (deviceCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	return collectDevice(ctx, t, icmpCollector{}.Collect, snmpCollector{}.Collect)
}
