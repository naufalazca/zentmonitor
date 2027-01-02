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
	if cfg.TargetPct <= 0 || cfg.TargetPct > 100 {
		return models.SLASettings{}, &ValidationError{"target_pct must be > 0 and <= 100"}
	}
	if cfg.MinCoveragePct < 0 || cfg.MinCoveragePct > 100 {
		return models.SLASettings{}, &ValidationError{"min_coverage_pct must be between 0 and 100"}
	}
	return s.db.SaveSLASettings(ctx, cfg, userID)
}
