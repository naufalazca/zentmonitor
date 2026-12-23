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

func TestGroupMetricsInterfaceHealth(t *testing.T) {
	// Optical power/temperature are keyed by ifIndex but are not traffic; they
	// get their own group instead of mixing into the interface link list.
	list := []models.Metric{
		{Metric: "mtxrOpticalRxPower", Labels: map[string]any{"ifIndex": "1"}},
		{Metric: "mtxrOpticalTxPower", Labels: map[string]any{"ifIndex": "1"}},
		{Metric: "mtxrOpticalTemperature", Labels: map[string]any{"ifIndex": "1"}},
		{Metric: "ifInOctets", Labels: map[string]any{"ifIndex": "1"}},
	}
	groups := groupMetrics(list)
	if len(groups) != 2 || groups[0].Group != "interfaces" || groups[1].Group != "interface-health" {
		t.Fatalf("groups = %#v want interfaces then interface-health", groups)
	}
	if len(groups[1].Metrics) != 3 {
		t.Fatalf("interface-health metrics = %#v", groups[1].Metrics)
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

func TestGroupMetricsMergedSensors(t *testing.T) {
	// Board 1+2, PSU 1+2 and the ping family each collapse into one sensor row;
	// the gauge PSU duplicates are dropped so the same unit is not listed twice.
	list := []models.Metric{
		{Metric: "board-temperature1", Labels: map[string]any{"group": "health"}},
		{Metric: "board-temperature2", Labels: map[string]any{"group": "health"}},
		{Metric: "mtxrHlPowerSupplyState", Labels: map[string]any{"group": "health"}},
		{Metric: "mtxrHlFanSpeed1", Labels: map[string]any{"group": "health"}},
		{Metric: "mtxrHlFanSpeed2", Labels: map[string]any{"group": "health"}},
		{Metric: "fan1-speed", Labels: map[string]any{"group": "health"}},
		{Metric: "fan2-speed", Labels: map[string]any{"group": "health"}},
		{Metric: "icmp.rtt_avg_ms"},
		{Metric: "icmp.loss_pct"},
	}
	info := map[string]MetricInfo{}
	for _, group := range groupMetrics(list) {
		for _, metric := range group.Metrics {
			info[metric.Name] = metric
		}
	}
	for _, dupe := range []string{"fan1-speed", "fan2-speed"} {
		if _, ok := info[dupe]; ok {
			t.Fatalf("gauge %s duplicate should be dropped when scalar twin exists", dupe)
		}
	}
	if got := info["mtxrHlFanSpeed2"]; got.Sensor != "fan" || got.Series != "Fan 2" {
		t.Fatalf("fan sensor = %#v", got)
	}
	for name, want := range map[string][2]string{
		"board-temperature1":     {"board-temperature", "Board 1"},
		"board-temperature2":     {"board-temperature", "Board 2"},
		"mtxrHlPowerSupplyState": {"psu-state", "PSU 1"},
		"icmp.rtt_avg_ms":        {"ping", "Latency"},
	} {
		got := info[name]
		if got.Sensor != want[0] || got.Series != want[1] {
			t.Fatalf("%s = sensor %q series %q want %q/%q", name, got.Sensor, got.Series, want[0], want[1])
		}
	}
	if info["board-temperature1"].SensorLabel != "Board Temperature" {
		t.Fatalf("sensor label = %q", info["board-temperature1"].SensorLabel)
	}
}

func TestGroupMetricsOltSplit(t *testing.T) {
	groups := groupMetrics([]models.Metric{
		{Metric: "olt_cdata_cpu_pct"},
		{Metric: "olt_cdata_ram_pct"},
		{Metric: "olt_cdata_uptime_s"},
		{Metric: "olt_cdata_registered_onu"},
		{Metric: "olt_cdata_online_onu"},
		{Metric: "olt_cdata_onu_alarm"},
		{Metric: "olt_cdata_alarms_active"},
		{Metric: "olt_cdata_onu_rx_power_dbm"},
	})
	want := map[string]string{
		"olt_cdata_cpu_pct":          "cpu",
		"olt_cdata_ram_pct":          "memory",
		"olt_cdata_uptime_s":         "availability",
		"olt_cdata_registered_onu":   "olt-status",
		"olt_cdata_online_onu":       "olt-status",
		"olt_cdata_onu_alarm":        "olt-status",
		"olt_cdata_alarms_active":    "olt",
		"olt_cdata_onu_rx_power_dbm": "redaman-pelanggan",
	}
	got := map[string]string{}
	for _, group := range groups {
		for _, metric := range group.Metrics {
			got[metric.Name] = group.Group
		}
	}
	for metric, wantGroup := range want {
		if got[metric] != wantGroup {
			t.Errorf("%s group = %q want %q", metric, got[metric], wantGroup)
		}
	}
}
