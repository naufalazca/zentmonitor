package services

import (
	"context"
	"sort"
	"strings"
	"time"

	"zentmonitor/models"
	"zentmonitor/snmpoid"
)

type MetricGroup struct {
	Group   string       `json:"group"`
	Label   string       `json:"label"`
	Metrics []MetricInfo `json:"metrics"`
}

type MetricInfo struct {
	Name    string `json:"name"`
	Display string `json:"display"`
	// LastTS is the newest sample of this metric the target ever stored. The
	// sensor board anchors its live window on it when the device went silent,
	// so an offline device still shows its last readings instead of "—".
	LastTS *time.Time `json:"last_ts,omitempty"`
	// Metrics sharing a Sensor id render as one sensor row with one line per
	// metric (board 1+2, PSU 1+2, ping latency family) instead of N rows.
	Sensor      string `json:"sensor,omitempty"`
	SensorLabel string `json:"sensor_label,omitempty"`
	Series      string `json:"series,omitempty"`
}

// metricSensors maps the metrics that must collapse into a single sensor row.
// A missing entry means the metric is its own row, which is still the default.
var metricSensors = map[string]struct{ sensor, label, series string }{
	"board-temperature1": {sensor: "board-temperature", label: "Board Temperature", series: "Board 1"},
	"board-temperature2": {sensor: "board-temperature", label: "Board Temperature", series: "Board 2"},

	"mtxrHlPowerSupplyState":       {sensor: "psu-state", label: "PSU State", series: "PSU 1"},
	"mtxrHlBackupPowerSupplyState": {sensor: "psu-state", label: "PSU State", series: "PSU 2"},

	"mtxrHlFanSpeed1": {sensor: "fan", label: "Fan", series: "Fan 1"},
	"mtxrHlFanSpeed2": {sensor: "fan", label: "Fan", series: "Fan 2"},
	"fan-state":       {sensor: "fan", label: "Fan", series: "Status"},

	"icmp.rtt_ms":        {sensor: "ping", label: "Ping", series: "Latency"},
	"icmp.rtt_avg_ms":    {sensor: "ping", label: "Ping", series: "Latency"},
	"icmp.rtt_min_ms":    {sensor: "ping", label: "Ping", series: "Minimum"},
	"icmp.rtt_max_ms":    {sensor: "ping", label: "Ping", series: "Maximum"},
	"icmp.rtt_stddev_ms": {sensor: "ping", label: "Ping", series: "Stddev"},
	"icmp.jitter_ms":     {sensor: "ping", label: "Ping", series: "Jitter"},
}

// gaugeDupes maps a MikroTik mtxrGaugeTable row to the scalar mtxrHl* OID that
// reports the same physical sensor. The scalar wins (clearer label, correct
// semantics, and the gauge PSU value is inverted), so the gauge row is dropped
// — but only when the scalar is actually present, otherwise a device that only
// exposes the gauge table would lose the reading.
var gaugeDupes = map[string]string{
	"psu1-state":      "mtxrHlPowerSupplyState",
	"psu2-state":      "mtxrHlBackupPowerSupplyState",
	"cpu-temperature": "mtxrHlProcessorTemperature",
	"fan1-speed":      "mtxrHlFanSpeed1",
	"fan2-speed":      "mtxrHlFanSpeed2",
}

var metricGroupOrder = []string{"system", "cpu", "memory", "interfaces", "interface-health", "health", "availability", "olt-status", "olt", "redaman-pelanggan", "other"}
var metricGroupLabels = map[string]string{
	"system":            "System",
	"cpu":               "CPU",
	"memory":            "Memory",
	"interfaces":        "Interfaces",
	"interface-health":  "Interface Health",
	"health":            "Health",
	"availability":      "Availability",
	"olt-status":        "OLT Status",
	"olt":               "OLT",
	"redaman-pelanggan": "Redaman Pelanggan",
	"other":             "Other",
}

// interfaceHealthMetrics are polled under the interfaces profile group (they
// are keyed by ifIndex and gated by the interface allowlist), but they are not
// traffic: surface them as their own "Interface Health" group so optical power
// and module temperature read together instead of mixed into the link list.
var interfaceHealthMetrics = map[string]bool{
	"mtxrOpticalRxPower":     true,
	"mtxrOpticalTxPower":     true,
	"mtxrOpticalTemperature": true,
}

// OLT script emits device health, ONU counters and customer attenuation
// together. Split by meaning so the board groups them like every other device.
var oltMetricGroups = map[string]string{
	"olt_cdata_cpu_pct":          "cpu",
	"olt_cdata_ram_pct":          "memory",
	"olt_cdata_uptime_s":         "availability",
	"olt_cdata_registered_onu":   "olt-status",
	"olt_cdata_online_onu":       "olt-status",
	"olt_cdata_onu_alarm":        "olt-status",
	"olt_cdata_onu_rx_power_dbm": "redaman-pelanggan",
}

func GroupFor(name string) string {
	if interfaceHealthMetrics[name] {
		return "interface-health"
	}
	if group, ok := oltMetricGroups[name]; ok {
		return group
	}
	if group := snmpoid.GroupFor(name); group != "" {
		return group
	}
	if strings.HasPrefix(name, "icmp.") {
		return "system"
	}
	if strings.HasPrefix(name, "olt_cdata_") {
		return "olt"
	}
	return "other"
}

func groupMetrics(list []models.Metric) []MetricGroup {
	// A table-derived gauge's metric name is just its row name (e.g.
	// "sfp-temperature"), so GroupFor can't classify it. Such rows carry their
	// poll group as a label; collect it per name and apply to every row of that
	// metric, including stale rows still stored without the label.
	tagged := make(map[string]string)
	for _, metric := range list {
		if group, ok := metric.Labels["group"].(string); ok && group != "" {
			tagged[metric.Metric] = group
		}
	}
	present := make(map[string]bool, len(list))
	for _, metric := range list {
		present[metric.Metric] = true
	}
	groups := make(map[string]map[string]MetricInfo)
	for _, metric := range list {
		// Drop a gauge duplicate only when its scalar twin is present; a device
		// that exposes just the gauge table keeps the reading.
		if twin, ok := gaugeDupes[metric.Metric]; ok && present[twin] {
			continue
		}
		group := GroupFor(metric.Metric)
		if tag, ok := tagged[metric.Metric]; ok {
			group = tag
		}
		if groups[group] == nil {
			groups[group] = make(map[string]MetricInfo)
		}
		ts := metric.TS
		info := MetricInfo{Name: metric.Metric, Display: DisplayName(metric.Metric), LastTS: &ts}
		if s, ok := metricSensors[metric.Metric]; ok {
			info.Sensor, info.SensorLabel, info.Series = s.sensor, s.label, s.series
		}
		if prev, ok := groups[group][metric.Metric]; ok && prev.LastTS != nil && prev.LastTS.After(metric.TS) {
			info.LastTS = prev.LastTS
		}
		groups[group][metric.Metric] = info
	}
	out := make([]MetricGroup, 0, len(groups))
	for _, group := range metricGroupOrder {
		items := groups[group]
		if len(items) == 0 {
			continue
		}
		metrics := make([]MetricInfo, 0, len(items))
		for _, item := range items {
			metrics = append(metrics, item)
		}
		sort.Slice(metrics, func(i, j int) bool { return metrics[i].Name < metrics[j].Name })
		out = append(out, MetricGroup{Group: group, Label: metricGroupLabels[group], Metrics: metrics})
	}
	return out
}

// Available is the sensor catalog: which metrics this target HAS, not which
// ones it reported in the last 15 minutes. A device that is down (or silent for
// a week) must still list its sensors, otherwise the board disappears exactly
// when its history is what the operator needs.
func (s *MetricService) Available(ctx context.Context, targetID, corporateID string) ([]MetricGroup, error) {
	list, err := s.db.LatestMetricsCatalog(ctx, targetID, corporateID)
	if err != nil {
		return nil, err
	}
	return groupMetrics(list), nil
}
