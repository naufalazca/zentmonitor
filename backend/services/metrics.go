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

// Availability returns the per-device and aggregate downtime breakdown over
// [from,to]. It is a thin pass-through so filters can be added in one place.
func (s *MetricService) Availability(ctx context.Context, corporateID string, from, to time.Time) (models.AvailabilityReport, error) {
	return s.db.Availability(ctx, corporateID, from, to)
}

// AvailabilityAt returns the availability breakdown for a single target only,
// so an RFO report measures just the device the incident belongs to.
func (s *MetricService) AvailabilityAt(ctx context.Context, corporateID, targetID string, from, to time.Time) (models.TargetAvailability, error) {
	return s.db.TargetAvailability(ctx, corporateID, targetID, from, to)
}

// Stats returns per-series min/avg/max over the same filter as Query. It is a
// separate call so the point query stays as cheap as before and stats failures
// don't blank the chart.
func (s *MetricService) Stats(ctx context.Context, f models.MetricFilter) ([]models.SeriesStats, error) {
	parts := strings.Split(f.Metric, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	f.Metric = strings.Join(parts, ",")
	return s.db.QueryStats(ctx, f)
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
