package services

import (
	"context"

	"zentmonitor/models"
)

// TargetService handles target CRUD and triggers a poller reload after
// mutations so changes apply without a restart.
type TargetService struct {
	db     *models.DB
	reload func()
}

func NewTargetService(db *models.DB, reload func()) *TargetService {
	return &TargetService{db: db, reload: reload}
}

func (s *TargetService) List(ctx context.Context) ([]models.Target, error) {
	return s.db.ListTargets(ctx)
}

func (s *TargetService) Get(ctx context.Context, id string) (models.Target, error) {
	return s.db.GetTarget(ctx, id)
}

func (s *TargetService) Create(ctx context.Context, t models.Target) (models.Target, error) {
	if err := normalizeTarget(&t); err != nil {
		return models.Target{}, err
	}
	if err := validateKindConfig(&t); err != nil {
		return models.Target{}, err
	}
	out, err := s.db.CreateTarget(ctx, t)
	if err == nil {
		s.triggerReload()
	}
	return out, err
}

func (s *TargetService) Update(ctx context.Context, t models.Target) (models.Target, error) {
	if t.Kind == "" {
		existing, err := s.db.GetTarget(ctx, t.ID)
		if err != nil {
			return models.Target{}, err
		}
		t.Kind = existing.Kind
	}
	if err := normalizeTarget(&t); err != nil {
		return models.Target{}, err
	}
	if err := validateKindConfig(&t); err != nil {
		return models.Target{}, err
	}
	out, err := s.db.UpdateTarget(ctx, t)
	if err == nil {
		s.triggerReload()
	}
	return out, err
}

func (s *TargetService) Delete(ctx context.Context, id string) error {
	err := s.db.DeleteTarget(ctx, id)
	if err == nil {
		s.triggerReload()
	}
	return err
}

// validateKindConfig runs kind-specific config checks after normalization.
func validateKindConfig(t *models.Target) error {
	switch t.Kind {
	case models.KindSNMP:
		if err := validateSNMPConfig(t.Config); err != nil {
			return err
		}
		return validateICMPConfig(t.Config)
	case models.KindICMP:
		return validateICMPConfig(t.Config)
	}
	return nil
}

func (s *TargetService) triggerReload() {
	if s.reload != nil {
		s.reload()
	}
}
