package services

import (
	"strings"
	"testing"

	"zentmonitor/models"
)

func TestValidatePageWidgets(t *testing.T) {
	valid := map[string][][]string{
		"dashboard": {
			{},
			nil,
			{"stats", "devices", "health"},
			{"health"},
			{"graph:abc", "graph:def", "stats"},
		},
		"graph": {
			{},
			{"charts", "olt", "memory"},
			{"memory"},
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
		widgets []string
	}{
		"unknown widget": {"graph", []string{"charts", "bogus"}},
		"duplicate":      {"dashboard", []string{"stats", "stats"}},
		"duplicate graph": {
			"dashboard", []string{"graph:abc", "graph:abc"},
		},
		"empty graph id": {"dashboard", []string{"graph:"}},
		"graph on wrong page": {
			"graph", []string{"graph:abc"},
		},
		"cross page":   {"graph", []string{"stats"}},
		"unknown page": {"nope", []string{"stats"}},
	}
	for name, c := range cases {
		if err := validatePageWidgets(c.page, c.widgets); err == nil {
			t.Fatalf("%s must fail", name)
		}
	}

	tooMany := make([]string, 21)
	for i := range tooMany {
		tooMany[i] = "stats"
	}
	if err := validatePageWidgets("dashboard", tooMany); err == nil ||
		!strings.Contains(err.Error(), "maksimal") {
		t.Fatalf("expected max-widget error, got %v", err)
	}
}

func TestDefaultPageWidgetsAreValid(t *testing.T) {
	for page := range pageWidgets {
		if err := validatePageWidgets(page, models.DefaultPageWidgets(page)); err != nil {
			t.Fatalf("%s default widgets invalid: %v", page, err)
		}
	}
	if got := models.DefaultPageWidgets("nope"); len(got) != 0 {
		t.Fatalf("unknown page should default empty, got %v", got)
	}
}
