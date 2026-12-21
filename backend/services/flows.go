package services

import (
	"context"
	"time"

	"github.com/google/uuid"

	"zentmonitor/models"
)

const (
	defaultFlowWindow = time.Hour
	maxFlowWindow     = 7 * 24 * time.Hour
	defaultFlowLimit  = 10
	maxFlowLimit      = 200
)

// FlowService reads NetFlow aggregates. Writing happens in the netflow listener.
type FlowService struct {
	db *models.DB
}

func NewFlowService(db *models.DB) *FlowService {
	return &FlowService{db: db}
}

// normalizeFlowWindow fills defaults and validates the shared window/target scope.
func normalizeFlowWindow(f models.FlowFilter) (models.FlowFilter, error) {
	now := time.Now().UTC()
	if f.To.IsZero() {
		f.To = now
	}
	if f.From.IsZero() {
		f.From = f.To.Add(-defaultFlowWindow)
	}
	if !f.To.After(f.From) {
		return f, &ValidationError{"to must be after from"}
	}
	if f.To.Sub(f.From) > maxFlowWindow {
		return f, &ValidationError{"range must be at most 7 days"}
	}
	if f.TargetID != "" {
		if _, err := uuid.Parse(f.TargetID); err != nil {
			return f, &ValidationError{"invalid target_id"}
		}
	}
	if f.Limit <= 0 {
		f.Limit = defaultFlowLimit
	}
	if f.Limit > maxFlowLimit {
		f.Limit = maxFlowLimit
	}
	return f, nil
}

// ASUsage returns per-AS rows plus the overall summary for the same filter.
func (s *FlowService) ASUsage(ctx context.Context, f models.FlowFilter) ([]models.FlowASUsage, models.FlowSummary, error) {
	f, err := normalizeFlowWindow(f)
	if err != nil {
		return nil, models.FlowSummary{}, err
	}
	rows, err := s.db.ListFlowASUsage(ctx, f)
	if err != nil {
		return nil, models.FlowSummary{}, err
	}
	summary, err := s.db.FlowSummary(ctx, f)
	if err != nil {
		return nil, models.FlowSummary{}, err
	}
	return rows, summary, nil
}

// ASIPUsage lists the busiest remote IPs inside one AS with the same window
// and scope rules as ASUsage.
func (s *FlowService) ASIPUsage(ctx context.Context, f models.FlowFilter) ([]models.FlowASIPUsage, error) {
	f, err := normalizeFlowWindow(f)
	if err != nil {
		return nil, err
	}
	if f.ASN == "" || len(f.ASN) > 32 {
		return nil, &ValidationError{"invalid asn"}
	}
	return s.db.ListFlowASIPUsage(ctx, f)
}

// ActiveTargetIDs lists targets with flow data in the max query window.
func (s *FlowService) ActiveTargetIDs(ctx context.Context, corporateID string) ([]string, error) {
	return s.db.ListFlowTargetIDs(ctx, corporateID, time.Now().UTC().Add(-maxFlowWindow))
}
