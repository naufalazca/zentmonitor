package services

import (
	"strings"
	"testing"

	"zentmonitor/models"
)

func TestValidatePageWidgets(t *testing.T) {
	valid := map[string][][]models.PageWidget{
		"dashboard": {
			{},
			nil,
			{{ID: "stats", Type: "stats"}, {ID: "devices", Type: "devices"}},
			{{ID: "health", Type: "health"}},
			{
				{ID: "graph:abc", Type: "graph"},
				{ID: "graph:def", Type: "graph", Config: &models.GraphWidgetConfig{
					DeviceID:      "dev-1",
					Metrics:       []string{"hrProcessorLoad", "hrStorageUsed"},
					Interfaces:    []string{"1"},
					RangeMs:       60 * 60 * 1000,
					BucketSeconds: 60,
				}},
				{ID: "card:abc", Type: "card", Config: &models.GraphWidgetConfig{
					DeviceID:      "dev-1",
					Metrics:       []string{"icmp.rtt_avg_ms", "icmp.loss_pct"},
					RangeMs:       60 * 60 * 1000,
					BucketSeconds: 60,
				}},
				{ID: "stats", Type: "stats"},
			},
		},
	}
	for page, cases := range valid {
		for _, widgets := range cases {
			if err := validatePageWidgets(page, widgets); err != nil {
				t.Fatalf("%s: expected %v to be valid, got %v", page, widgets, err)
			}
		}
	}

	cases := map[string]struct {
		page    string
		widgets []models.PageWidget
	}{
		"unknown type": {
			"dashboard", []models.PageWidget{{ID: "x", Type: "bogus"}},
		},
		"duplicate id": {
			"dashboard", []models.PageWidget{
				{ID: "stats", Type: "stats"},
				{ID: "stats", Type: "devices"},
			},
		},
		"duplicate graph id": {
			"dashboard", []models.PageWidget{
				{ID: "graph:abc", Type: "graph"},
				{ID: "graph:abc", Type: "graph"},
			},
		},
		"empty id": {
			"dashboard", []models.PageWidget{{ID: "", Type: "stats"}},
		},
		"graph id without prefix": {
			"dashboard", []models.PageWidget{{ID: "abc", Type: "graph"}},
		},
		"graph bad range": {
			"dashboard", []models.PageWidget{
				{ID: "graph:abc", Type: "graph", Config: &models.GraphWidgetConfig{RangeMs: 12345}},
			},
		},
		"graph bad bucket": {
			"dashboard", []models.PageWidget{
				{ID: "graph:abc", Type: "graph", Config: &models.GraphWidgetConfig{BucketSeconds: 7}},
			},
		},
		"graph empty group": {
			"dashboard", []models.PageWidget{
				{ID: "graph:abc", Type: "graph", Config: &models.GraphWidgetConfig{Groups: []string{""}}},
			},
		},
		"graph empty metric": {
			"dashboard", []models.PageWidget{
				{ID: "graph:abc", Type: "graph", Config: &models.GraphWidgetConfig{Metrics: []string{""}}},
			},
		},
		"config on non graph": {
			"dashboard", []models.PageWidget{
				{ID: "stats", Type: "stats", Config: &models.GraphWidgetConfig{}},
			},
		},
		"card id without prefix": {
			"dashboard", []models.PageWidget{
				{ID: "abc", Type: "card", Config: &models.GraphWidgetConfig{}},
			},
		},
		"card without config": {
			"dashboard", []models.PageWidget{{ID: "card:abc", Type: "card"}},
		},
		"card empty metric": {
			"dashboard", []models.PageWidget{
				{ID: "card:abc", Type: "card", Config: &models.GraphWidgetConfig{
					Metrics: []string{""},
				}},
			},
		},
		"card bad range": {
			"dashboard", []models.PageWidget{
				{ID: "card:abc", Type: "card", Config: &models.GraphWidgetConfig{RangeMs: 12345}},
			},
		},
		"unknown page": {"nope", []models.PageWidget{{ID: "stats", Type: "stats"}}},
	}
	for name, c := range cases {
		if err := validatePageWidgets(c.page, c.widgets); err == nil {
			t.Fatalf("%s must fail", name)
		}
	}

	tooMany := make([]models.PageWidget, 21)
	for i := range tooMany {
		tooMany[i] = models.PageWidget{ID: "graph:" + strings.Repeat("a", i+1), Type: "graph"}
	}
	if err := validatePageWidgets("dashboard", tooMany); err == nil ||
		!strings.Contains(err.Error(), "maksimal") {
		t.Fatalf("expected max-widget error, got %v", err)
	}
}

func TestEmptyLayoutIsValid(t *testing.T) {
	// No saved row is an empty board, not a seeded default. An empty list must
	// still validate as a saved layout.
	for page := range pageWidgets {
		if err := validatePageWidgets(page, []models.PageWidget{}); err != nil {
			t.Fatalf("%s empty layout invalid: %v", page, err)
		}
	}
}
