package models

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// PageLayout is the widget arrangement for one page. There is no per-user row:
// the app authenticates as one account today, so each page has a single global
// layout.
type PageLayout struct {
	Widgets   []string  `json:"widgets"`
	UpdatedAt time.Time `json:"updated_at"`
}

// defaultPageWidgets maps a page to the widget order used when the table has no
// row for it, e.g. a database migrated from before the page existed. Only the
// dashboard uses page layouts; the graph page renders a fixed order.
var defaultPageWidgets = map[string][]string{
	"dashboard": {"stats", "devices", "health"},
}

// DefaultPageWidgets returns a copy of the default order for a page, or an
// empty slice for an unknown page.
func DefaultPageWidgets(page string) []string {
	return append([]string(nil), defaultPageWidgets[page]...)
}

func (s *DB) GetPageLayout(ctx context.Context, page string) (PageLayout, error) {
	var raw []byte
	var updatedAt time.Time
	err := s.pool.QueryRow(ctx,
		`SELECT widgets, updated_at FROM page_layouts WHERE page = $1`,
		page,
	).Scan(&raw, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return PageLayout{Widgets: DefaultPageWidgets(page)}, nil
	}
	if err != nil {
		return PageLayout{}, err
	}
	var widgets []string
	if err := json.Unmarshal(raw, &widgets); err != nil {
		return PageLayout{}, err
	}
	return PageLayout{Widgets: widgets, UpdatedAt: updatedAt}, nil
}

func (s *DB) SavePageLayout(ctx context.Context, page string, widgets []string) (PageLayout, error) {
	raw, err := json.Marshal(widgets)
	if err != nil {
		return PageLayout{}, err
	}
	var stored []byte
	var updatedAt time.Time
	err = s.pool.QueryRow(ctx, `
		INSERT INTO page_layouts (page, widgets) VALUES ($1, $2::jsonb)
		ON CONFLICT (page) DO UPDATE SET widgets = EXCLUDED.widgets, updated_at = now()
		RETURNING widgets, updated_at`,
		page, string(raw),
	).Scan(&stored, &updatedAt)
	if err != nil {
		return PageLayout{}, err
	}
	var out []string
	if err := json.Unmarshal(stored, &out); err != nil {
		return PageLayout{}, err
	}
	return PageLayout{Widgets: out, UpdatedAt: updatedAt}, nil
}
