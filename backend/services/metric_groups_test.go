package services

import (
	"testing"

	"zentmonitor/models"
)

func TestGroupMetrics(t *testing.T) {
	list := []models.Metric{{Metric: "mtxrHlProcessorTemperature"}, {Metric: "ifInOctets"}, {Metric: "sysUpTime"}, {Metric: "hrProcessorLoad"}, {Metric: "hrMemoryUsedPct"}, {Metric: "unknownMetric"}, {Metric: "icmp.up"}, {Metric: "ifInOctets"}}
	groups := groupMetrics(list)
	if len(groups) != 6 {
		t.Fatalf("groupMetrics groups = %d want 6", len(groups))
	}
	for i, want := range []string{"system", "cpu", "memory", "interfaces", "health", "other"} {
		if groups[i].Group != want {
			t.Fatalf("group %d = %q want %q", i, groups[i].Group, want)
		}
	}
	if len(groups[3].Metrics) != 1 || groups[3].Metrics[0].Name != "ifInOctets" {
		t.Fatalf("interfaces metrics = %#v", groups[3].Metrics)
	}
}

func TestGroupMetricsTableGauge(t *testing.T) {
	// Gauge rows carry their poll group as a label; a stale row of the same
	// metric without the label must follow the tag, not fall into "other".
	list := []models.Metric{
		{Metric: "sfp-temperature", Labels: map[string]any{"group": "health"}},
		{Metric: "sfp-temperature"},
	}
	groups := groupMetrics(list)
	if len(groups) != 1 || groups[0].Group != "health" {
		t.Fatalf("groups = %#v want single health", groups)
	}
}
