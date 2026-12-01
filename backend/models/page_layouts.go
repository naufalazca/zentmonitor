package models

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// GraphWidgetConfig is the per-widget state of a dashboard metric graph. Each
// graph widget owns its device, metric groups, interfaces, range, and bucket so
// editing one widget never touches another.
type GraphWidgetConfig struct {
	DeviceID      string   `json:"deviceId"`
	Groups        []string `json:"groups"`
	Interfaces    []string `json:"interfaces"`
	RangeMs       int64    `json:"rangeMs"`
	BucketSeconds int      `json:"bucketSeconds"`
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

// defaultPageWidgets maps a page to the widget order used when the table has no
// row for it, e.g. a database migrated from before the page existed. Only the
// dashboard uses page layouts; the graph page renders a fixed order.
var defaultPageWidgets = map[string][]PageWidget{
	"dashboard": {
		{ID: "stats", Type: "stats"},
		{ID: "devices", Type: "devices"},
		{ID: "health", Type: "health"},
	},
}

// DefaultPageWidgets returns a copy of the default order for a page, or an
// empty slice for an unknown page.
func DefaultPageWidgets(page string) []PageWidget {
	return append([]PageWidget(nil), defaultPageWidgets[page]...)
}

func (s *DB) GetPageLayout(ctx context.Context, page, userID string) (PageLayout, error) {
	var raw []byte
	var updatedAt time.Time
	err := s.pool.QueryRow(ctx,
		`SELECT widgets, updated_at FROM page_layouts WHERE page = $1 AND user_id = $2`,
		page, userID,
	).Scan(&raw, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return PageLayout{Widgets: DefaultPageWidgets(page)}, nil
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
		widgets = append(widgets, widget)
	}
	return widgets, nil
}

func pageWidgetFromLegacy(value string) PageWidget {
	if strings.HasPrefix(value, "graph:") {
		return PageWidget{ID: value, Type: "graph"}
	}
	return PageWidget{ID: value, Type: value}
}
