package services

import (
	"context"
	"fmt"
	"strings"

	"zentmonitor/models"
)

const (
	maxPageWidgets = 20
	graphPrefix    = "graph:"
)

// pageWidgets is the fixed widget registry per page. Adding a widget means
// adding its type here (backend) and in the frontend registry.
var pageWidgets = map[string]map[string]bool{
	"dashboard": {
		"stats":   true,
		"devices": true,
		"health":  true,
		"graph":   true,
	},
	"graph": {
		"charts": true,
		"olt":    true,
		"memory": true,
	},
}

// PageLayoutService reads and writes the global widget arrangement per page.
type PageLayoutService struct {
	db *models.DB
}

func NewPageLayoutService(db *models.DB) *PageLayoutService {
	return &PageLayoutService{db: db}
}

func (s *PageLayoutService) Get(ctx context.Context, page string) (models.PageLayout, error) {
	if _, ok := pageWidgets[page]; !ok {
		return models.PageLayout{}, &ValidationError{fmt.Sprintf("page %q tidak dikenal", page)}
	}
	layout, err := s.db.GetPageLayout(ctx, page)
	if err != nil {
		return models.PageLayout{}, err
	}
	if len(layout.Widgets) == 0 {
		layout.Widgets = models.DefaultPageWidgets(page)
	}
	return layout, nil
}

func (s *PageLayoutService) Save(ctx context.Context, page string, widgets []string) (models.PageLayout, error) {
	if err := validatePageWidgets(page, widgets); err != nil {
		return models.PageLayout{}, err
	}
	if widgets == nil {
		widgets = []string{}
	}
	return s.db.SavePageLayout(ctx, page, widgets)
}

func validatePageWidgets(page string, widgets []string) error {
	valid, ok := pageWidgets[page]
	if !ok {
		return &ValidationError{fmt.Sprintf("page %q tidak dikenal", page)}
	}
	if len(widgets) > maxPageWidgets {
		return &ValidationError{fmt.Sprintf("maksimal %d widget", maxPageWidgets)}
	}
	graphIDs := make(map[string]bool)
	seen := make(map[string]bool, len(widgets))
	for _, widget := range widgets {
		if strings.HasPrefix(widget, graphPrefix) && valid["graph"] {
			id := strings.TrimPrefix(widget, graphPrefix)
			if id == "" || strings.ContainsAny(id, " \t\n\r") {
				return &ValidationError{fmt.Sprintf("widget %q tidak valid", widget)}
			}
			if graphIDs[id] {
				return &ValidationError{fmt.Sprintf("widget %q duplikat", widget)}
			}
			graphIDs[id] = true
			continue
		}
		if !valid[widget] {
			return &ValidationError{fmt.Sprintf("widget %q tidak dikenal", widget)}
		}
		if seen[widget] {
			return &ValidationError{fmt.Sprintf("widget %q duplikat", widget)}
		}
		seen[widget] = true
	}
	return nil
}
