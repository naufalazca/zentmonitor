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
	cardPrefix     = "card:"
)

// pageWidgets is the fixed widget registry per page. Adding a widget means
// adding its type here (backend) and in the frontend registry.
var pageWidgets = map[string]map[string]bool{
	"dashboard": {
		"stats":   true,
		"devices": true,
		"health":  true,
		"graph":   true,
		"card":    true,
	},
	// The graph page renders a fixed order and does not save layouts, but keep
	// its types registered so an old stored row still validates.
	"graph": {
		"charts": true,
		"olt":    true,
		"memory": true,
	},
}

// allowedGraphRanges mirrors RANGE_OPTIONS in metric-range-controls.tsx.
var allowedGraphRanges = map[int64]bool{
	60 * 60 * 1000:           true,
	6 * 60 * 60 * 1000:       true,
	12 * 60 * 60 * 1000:      true,
	24 * 60 * 60 * 1000:      true,
	3 * 24 * 60 * 60 * 1000:  true,
	7 * 24 * 60 * 60 * 1000:  true,
	30 * 24 * 60 * 60 * 1000: true,
}

// allowedGraphBuckets mirrors INTERVAL_OPTIONS in metric-range-controls.tsx.
var allowedGraphBuckets = map[int]bool{60: true, 300: true, 600: true}

// PageLayoutService reads and writes the per-user widget arrangement for a page.
type PageLayoutService struct {
	db *models.DB
}

func NewPageLayoutService(db *models.DB) *PageLayoutService {
	return &PageLayoutService{db: db}
}

func (s *PageLayoutService) Get(ctx context.Context, page, userID string) (models.PageLayout, error) {
	if _, ok := pageWidgets[page]; !ok {
		return models.PageLayout{}, &ValidationError{fmt.Sprintf("page %q tidak dikenal", page)}
	}
	layout, err := s.db.GetPageLayout(ctx, page, userID)
	if err != nil {
		return models.PageLayout{}, err
	}
	return layout, nil
}

func (s *PageLayoutService) Save(ctx context.Context, page, userID string, widgets []models.PageWidget) (models.PageLayout, error) {
	if err := validatePageWidgets(page, widgets); err != nil {
		return models.PageLayout{}, err
	}
	if widgets == nil {
		widgets = []models.PageWidget{}
	}
	return s.db.SavePageLayout(ctx, page, userID, widgets)
}

func validatePageWidgets(page string, widgets []models.PageWidget) error {
	valid, ok := pageWidgets[page]
	if !ok {
		return &ValidationError{fmt.Sprintf("page %q tidak dikenal", page)}
	}
	if len(widgets) > maxPageWidgets {
		return &ValidationError{fmt.Sprintf("maksimal %d widget", maxPageWidgets)}
	}
	seen := make(map[string]bool, len(widgets))
	for _, widget := range widgets {
		if widget.Type == "" || !valid[widget.Type] {
			return &ValidationError{fmt.Sprintf("widget %q tidak dikenal", widget.Type)}
		}
		if widget.ID == "" || strings.ContainsAny(widget.ID, " \t\n\r") {
			return &ValidationError{fmt.Sprintf("widget %q tidak valid", widget.ID)}
		}
		if seen[widget.ID] {
			return &ValidationError{fmt.Sprintf("widget %q duplikat", widget.ID)}
		}
		seen[widget.ID] = true
		if widget.Type == "graph" {
			if !strings.HasPrefix(widget.ID, graphPrefix) || len(widget.ID) == len(graphPrefix) {
				return &ValidationError{fmt.Sprintf("widget %q tidak valid", widget.ID)}
			}
			if err := validateGraphConfig(widget.Config); err != nil {
				return err
			}
		} else if widget.Type == "card" {
			if !strings.HasPrefix(widget.ID, cardPrefix) || len(widget.ID) == len(cardPrefix) {
				return &ValidationError{fmt.Sprintf("widget %q tidak valid", widget.ID)}
			}
			if err := validateCardConfig(widget.Config); err != nil {
				return err
			}
		} else if widget.Config != nil {
			return &ValidationError{fmt.Sprintf("widget %q tidak menerima config", widget.ID)}
		}
	}
	return nil
}

func validateCardConfig(config *models.GraphWidgetConfig) error {
	if config == nil {
		return &ValidationError{"config card: wajib ada"}
	}
	return validateGraphConfig(config)
}

func validateGraphConfig(config *models.GraphWidgetConfig) error {
	if config == nil {
		return nil
	}
	// Legacy flat fields still validate so an old row can be re-saved as-is. A
	// flat selection without a device id is invalid rather than silently empty.
	if config.DeviceID != "" || len(config.Metrics) > 0 ||
		len(config.Groups) > 0 || len(config.Interfaces) > 0 {
		if err := validateDeviceSelection(models.GraphWidgetDevice{
			DeviceID:   config.DeviceID,
			Metrics:    config.Metrics,
			Groups:     config.Groups,
			Interfaces: config.Interfaces,
		}); err != nil {
			return err
		}
	}
	seen := make(map[string]bool, len(config.Devices))
	for _, device := range config.Devices {
		if seen[device.DeviceID] {
			return &ValidationError{"config: device duplikat"}
		}
		seen[device.DeviceID] = true
		if err := validateDeviceSelection(device); err != nil {
			return err
		}
	}
	if config.RangeMs != 0 && !allowedGraphRanges[config.RangeMs] {
		return &ValidationError{"config: range tidak valid"}
	}
	if config.BucketSeconds != 0 && !allowedGraphBuckets[config.BucketSeconds] {
		return &ValidationError{"config: interval tidak valid"}
	}
	return nil
}

func validateDeviceSelection(device models.GraphWidgetDevice) error {
	if device.DeviceID == "" {
		return &ValidationError{"config: device tidak valid"}
	}
	metrics := make(map[string]bool, len(device.Metrics))
	for _, name := range device.Metrics {
		if name == "" {
			return &ValidationError{"config: metrics tidak valid"}
		}
		if metrics[name] {
			return &ValidationError{"config: metrics duplikat"}
		}
		metrics[name] = true
	}
	for _, group := range device.Groups {
		if group == "" {
			return &ValidationError{"config: groups tidak valid"}
		}
	}
	interfaces := make(map[string]bool, len(device.Interfaces))
	for _, id := range device.Interfaces {
		if id == "" {
			return &ValidationError{"config: interfaces tidak valid"}
		}
		if interfaces[id] {
			return &ValidationError{"config: interfaces duplikat"}
		}
		interfaces[id] = true
	}
	return nil
}
