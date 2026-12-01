package services

import (
	"context"
	"strings"
	"time"

	"zentmonitor/models"
)

type MetricService struct {
	db *models.DB
}

func NewMetricService(db *models.DB) *MetricService {
	return &MetricService{db: db}
}

func (s *MetricService) Query(ctx context.Context, f models.MetricFilter) ([]models.Metric, error) {
	parts := strings.Split(f.Metric, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	f.Metric = strings.Join(parts, ",")
	list, err := s.db.QueryMetrics(ctx, f)
	if err != nil {
		return nil, err
	}
	return withDisplay(list), nil
}

// Latest returns the newest values per series, scoped to one corporate when
// corporateID is set (client role).
func (s *MetricService) Latest(ctx context.Context, targetID, corporateID string) ([]models.Metric, error) {
	list, err := s.db.LatestMetricsScoped(ctx, targetID, corporateID)
	if err != nil {
		return nil, err
	}
	return withDisplay(list), nil
}

// Availability returns per-device, per-day uptime over [from,to]. The model
// already fills availability_pct (up_ratio*100); this stays a thin pass-through
// so there is one place to add filters later.
func (s *MetricService) Availability(ctx context.Context, corporateID string, from, to time.Time) ([]models.DailyAvailability, error) {
	return s.db.DailyAvailability(ctx, corporateID, from, to)
}

func withDisplay(list []models.Metric) []models.Metric {
	for i := range list {
		list[i].Display = DisplayName(list[i].Metric)
		list[i].DisplayValue = DisplayValue(list[i].Metric, list[i].Value)
		// "group" is internal poll metadata (set on table gauges so they group
		// under health instead of "other"); drop it so it never splits a
		// chart series against older rows stored without it.
		delete(list[i].Labels, "group")
	}
	return list
}
