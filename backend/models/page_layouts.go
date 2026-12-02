package models

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// GraphWidgetDevice is one device's selection inside a multi-device widget.
// Each entry owns its own metrics and interfaces so two devices never share a
// series; range and bucket stay widget-wide in GraphWidgetConfig. Groups is the
// legacy bundle selection, kept so old rows still decode.
type GraphWidgetDevice struct {
	DeviceID   string   `json:"deviceId"`
	Metrics    []string `json:"metrics"`
	Groups     []string `json:"groups,omitempty"`
	Interfaces []string `json:"interfaces"`
}

// GraphWidgetConfig is the per-widget state of a dashboard metric widget.
// Devices holds the current multi-device selections; the flat DeviceID/Metrics/
// Groups/Interfaces fields are the legacy single-device shape. They are kept
// only so old rows still decode and are dropped on the next save.
type GraphWidgetConfig struct {
	Devices       []GraphWidgetDevice `json:"devices,omitempty"`
	DeviceID      string              `json:"deviceId,omitempty"`
	Metrics       []string            `json:"metrics,omitempty"`
	Groups        []string            `json:"groups,omitempty"`
	Interfaces    []string            `json:"interfaces,omitempty"`
	RangeMs       int64               `json:"rangeMs"`
	BucketSeconds int                 `json:"bucketSeconds"`
}

// PageWidget is one entry in a page layout. ID is the stable identity the
// frontend uses to isolate widgets of the same type.
type PageWidget struct {
	ID     string             `json:"id"`
	Type   string             `json:"type"`
	Config *GraphWidgetConfig `json:"config,omitempty"`
}

// PageLayout is the widget arrangement a single user sees for one page. Each
// row is keyed by (page, user_id); a superadmin edits any user's row.
type PageLayout struct {
	Widgets   []PageWidget `json:"widgets"`
	UpdatedAt time.Time    `json:"updated_at"`
}

func (s *DB) GetPageLayout(ctx context.Context, page, userID string) (PageLayout, error) {
	var raw []byte
	var updatedAt time.Time
	err := s.pool.QueryRow(ctx,
		`SELECT widgets, updated_at FROM page_layouts WHERE page = $1 AND user_id = $2`,
		page, userID,
	).Scan(&raw, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		// No saved row means an empty board, not a seeded default: the user
		// asked for an empty config to stay empty.
		return PageLayout{Widgets: []PageWidget{}}, nil
	}
	if err != nil {
		return PageLayout{}, err
	}
	widgets, err := decodePageWidgets(raw)
	if err != nil {
		return PageLayout{}, err
	}
	return PageLayout{Widgets: widgets, UpdatedAt: updatedAt}, nil
}

func (s *DB) SavePageLayout(ctx context.Context, page, userID string, widgets []PageWidget) (PageLayout, error) {
	raw, err := json.Marshal(widgets)
	if err != nil {
		return PageLayout{}, err
	}
	var stored []byte
	var updatedAt time.Time
	err = s.pool.QueryRow(ctx, `
		INSERT INTO page_layouts (page, user_id, widgets) VALUES ($1, $2, $3::jsonb)
		ON CONFLICT (page, user_id) DO UPDATE SET widgets = EXCLUDED.widgets, updated_at = now()
		RETURNING widgets, updated_at`,
		page, userID, string(raw),
	).Scan(&stored, &updatedAt)
	if asForeignKeyViolation(err) {
		return PageLayout{}, ErrNotFound
	}
	if err != nil {
		return PageLayout{}, err
	}
	out, err := decodePageWidgets(stored)
	if err != nil {
		return PageLayout{}, err
	}
	return PageLayout{Widgets: out, UpdatedAt: updatedAt}, nil
}

// decodePageWidgets accepts both the current entry objects and the legacy
// string array still stored by older rows: "stats" becomes a stats entry and
// "graph:abc" becomes a graph entry keyed by its old widget string.
func decodePageWidgets(raw []byte) ([]PageWidget, error) {
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	widgets := make([]PageWidget, 0, len(items))
	for _, item := range items {
		var legacy string
		if err := json.Unmarshal(item, &legacy); err == nil {
			widgets = append(widgets, pageWidgetFromLegacy(legacy))
			continue
		}
		var widget PageWidget
		if err := json.Unmarshal(item, &widget); err != nil {
			return nil, err
		}
		if widget.ID == "" {
			widget.ID = widget.Type
		}
		normalizeWidgetConfig(widget.Config)
		widgets = append(widgets, widget)
	}
	return widgets, nil
}

// normalizeWidgetConfig folds the legacy single-device fields into the Devices
// list so every decoded row uses one shape. Range and bucket are untouched.
func normalizeWidgetConfig(config *GraphWidgetConfig) {
	if config == nil || len(config.Devices) > 0 || config.DeviceID == "" {
		return
	}
	config.Devices = []GraphWidgetDevice{{
		DeviceID:   config.DeviceID,
		Metrics:    config.Metrics,
		Groups:     config.Groups,
		Interfaces: config.Interfaces,
	}}
	config.DeviceID = ""
	config.Metrics = nil
	config.Groups = nil
	config.Interfaces = nil
}

func pageWidgetFromLegacy(value string) PageWidget {
	if strings.HasPrefix(value, "graph:") {
		return PageWidget{ID: value, Type: "graph"}
	}
	if strings.HasPrefix(value, "card:") {
		return PageWidget{ID: value, Type: "card"}
	}
	return PageWidget{ID: value, Type: value}
}
