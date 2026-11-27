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
	return s.db.QueryMetrics(ctx, f)
}

func (s *MetricService) Latest(ctx context.Context, targetID string) ([]models.Metric, error) {
	return s.db.LatestMetrics(ctx, targetID)
}
