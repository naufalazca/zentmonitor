package services

import (
	"context"
	"sort"
	"strings"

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
}

var metricGroupOrder = []string{"system", "cpu", "memory", "interfaces", "health", "olt", "other"}
var metricGroupLabels = map[string]string{"system": "System", "cpu": "CPU", "memory": "Memory", "interfaces": "Interfaces", "health": "Health", "olt": "OLT", "other": "Other"}

func GroupFor(name string) string {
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
	groups := make(map[string]map[string]MetricInfo)
	for _, metric := range list {
		group := GroupFor(metric.Metric)
		if tag, ok := tagged[metric.Metric]; ok {
			group = tag
		}
		if groups[group] == nil {
			groups[group] = make(map[string]MetricInfo)
		}
		groups[group][metric.Metric] = MetricInfo{Name: metric.Metric, Display: DisplayName(metric.Metric)}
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
