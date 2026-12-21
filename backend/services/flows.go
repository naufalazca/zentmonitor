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

func (s *FlowService) ASUsage(ctx context.Context, f models.FlowFilter) ([]models.FlowASUsage, error) {
	now := time.Now().UTC()
	if f.To.IsZero() {
		f.To = now
	}
	if f.From.IsZero() {
		f.From = f.To.Add(-defaultFlowWindow)
	}
	if !f.To.After(f.From) {
		return nil, &ValidationError{"to must be after from"}
	}
	if f.To.Sub(f.From) > maxFlowWindow {
		return nil, &ValidationError{"range must be at most 7 days"}
	}
	if f.TargetID != "" {
		if _, err := uuid.Parse(f.TargetID); err != nil {
			return nil, &ValidationError{"invalid target_id"}
		}
	}
	if f.Limit <= 0 {
		f.Limit = defaultFlowLimit
	}
	if f.Limit > maxFlowLimit {
		f.Limit = maxFlowLimit
	}
	return s.db.ListFlowASUsage(ctx, f)
}

// ASIPUsage lists the busiest remote IPs inside one AS with the same window
// and scope rules as ASUsage.
func (s *FlowService) ASIPUsage(ctx context.Context, f models.FlowFilter) ([]models.FlowASIPUsage, error) {
	now := time.Now().UTC()
	if f.To.IsZero() {
		f.To = now
	}
	if f.From.IsZero() {
		f.From = f.To.Add(-defaultFlowWindow)
	}
	if !f.To.After(f.From) {
		return nil, &ValidationError{"to must be after from"}
	}
	if f.To.Sub(f.From) > maxFlowWindow {
		return nil, &ValidationError{"range must be at most 7 days"}
	}
	if f.TargetID != "" {
		if _, err := uuid.Parse(f.TargetID); err != nil {
			return nil, &ValidationError{"invalid target_id"}
		}
	}
	if f.ASN == "" || len(f.ASN) > 32 {
		return nil, &ValidationError{"invalid asn"}
	}
	if f.Limit <= 0 {
		f.Limit = defaultFlowLimit
	}
	if f.Limit > maxFlowLimit {
		f.Limit = maxFlowLimit
	}
	return s.db.ListFlowASIPUsage(ctx, f)
}
