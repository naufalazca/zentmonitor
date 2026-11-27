package services

import (
	"context"

	"zentmonitor/models"
)

type MetricService struct {
	db *models.DB
}

func NewMetricService(db *models.DB) *MetricService {
	return &MetricService{db: db}
}

func (s *MetricService) Query(ctx context.Context, f models.MetricFilter) ([]models.Metric, error) {
	list, err := s.db.QueryMetrics(ctx, f)
	if err != nil {
		return nil, err
	}
	return withDisplay(list), nil
}

func (s *MetricService) Latest(ctx context.Context, targetID string) ([]models.Metric, error) {
	list, err := s.db.LatestMetrics(ctx, targetID)
	if err != nil {
		return nil, err
	}
	return withDisplay(list), nil
}

func withDisplay(list []models.Metric) []models.Metric {
	for i := range list {
		list[i].Display = DisplayName(list[i].Metric)
		list[i].DisplayValue = DisplayValue(list[i].Metric, list[i].Value)
	}
	return list
}
