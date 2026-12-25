package services

import (
	"context"

	"zentmonitor/models"
)

// SettingsService manages global runtime settings stored in Postgres.
type SettingsService struct {
	db *models.DB
}

func NewSettingsService(db *models.DB) *SettingsService {
	return &SettingsService{db: db}
}

func (s *SettingsService) SLA(ctx context.Context) (models.SLASettings, error) {
	return s.db.GetSLASettings(ctx)
}

func (s *SettingsService) UpdateSLA(ctx context.Context, cfg models.SLASettings, userID *string) (models.SLASettings, error) {
	return s.db.SaveSLASettings(ctx, cfg, userID)
}
