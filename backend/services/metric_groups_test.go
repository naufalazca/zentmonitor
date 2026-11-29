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
