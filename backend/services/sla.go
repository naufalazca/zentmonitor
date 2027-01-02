package services

import (
	"context"
	"time"

	"zentmonitor/models"
)

// SLA returns the per-device SLA verdicts for [from,to] in loc. It reuses the
// availability pipeline (segments + SoF annotation + ApplySLAPolicy) so the SLA
// page can never disagree with the Ketersediaan page, then layers the SLA
// verdict (target, coverage threshold, incident counts, SoF composition) on top.
func (s *MetricService) SLA(ctx context.Context, corporateID string, from, to time.Time, loc *time.Location) (models.SLAReport, error) {
	report, err := s.db.AvailabilityIn(ctx, corporateID, from, to, loc)
	if err != nil {
		return models.SLAReport{}, err
	}
	incidents, err := s.db.ListIncidents(ctx, corporateID, from, to)
	if err != nil {
		return models.SLAReport{}, err
	}
	policy, err := s.db.GetSLASettings(ctx)
	if err != nil {
		return models.SLAReport{}, err
	}
	overrides, err := s.db.TargetSLAOverrides(ctx, corporateID)
	if err != nil {
		return models.SLAReport{}, err
	}
	annotateSegments(report.Devices, incidents)
	models.ApplySLAPolicy(&report, policy, loc)
	return models.BuildSLAReport(report, incidents, policy, overrides), nil
}
