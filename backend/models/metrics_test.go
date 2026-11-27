package models

import (
	"testing"
	"time"
)

func TestDedupeInterfaceSeries(t *testing.T) {
	t0 := time.Unix(100, 0)
	t1 := time.Unix(200, 0)
	ms := []Metric{
		{Metric: "ifInOctets", Value: 1, Labels: map[string]any{"ifIndex": "7"}, TS: t0},
		{Metric: "ifInOctets", Value: 2, Labels: map[string]any{"ifIndex": "7", "name": "sfp1"}, TS: t1},
		{Metric: "ifInOctets", Value: 3, Labels: map[string]any{"ifIndex": "1"}, TS: t0},
		{Metric: "hrDiskUsedPct", Value: 10, Labels: map[string]any{"name": "system disk"}, TS: t0},
		{Metric: "hrMemoryUsedPct", Value: 20, Labels: map[string]any{"name": "main memory"}, TS: t0},
	}
	out := dedupeInterfaceSeries(ms)
	if len(out) != 4 {
		t.Fatalf("got %d series, want 4 (if7 collapsed, other labels distinct)", len(out))
	}
	for _, m := range out {
		if m.Metric == "ifInOctets" && m.Labels["ifIndex"] == "7" {
			if m.Value != 2 || m.Labels["name"] != "sfp1" {
				t.Fatalf("if7 should keep the freshest named row, got value=%v labels=%v", m.Value, m.Labels)
			}
		}
	}
}
