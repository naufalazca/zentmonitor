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
// [from,to], bucketed into days in loc (nil = UTC). Down/unknown segments are
// annotated with the operator RFO that overlaps them, so the UI renders one
// merged row per outage without joining anything client-side.
func (s *MetricService) Availability(ctx context.Context, corporateID string, from, to time.Time, loc *time.Location) (models.AvailabilityReport, error) {
	report, err := s.db.AvailabilityIn(ctx, corporateID, from, to, loc)
	if err != nil {
		return report, err
	}
	incidents, err := s.db.ListIncidents(ctx, corporateID, from, to)
	if err != nil {
		return report, err
	}
	policy, err := s.db.GetSLASettings(ctx)
	if err != nil {
		return report, err
	}
	annotateSegments(report.Devices, incidents)
	models.ApplySLAPolicy(&report, policy, loc)
	return report, nil
}

// annotateSegments puts the most recently updated overlapping incident on each
// down span. Matching is by target and time overlap; an outage without a
// recorded RFO keeps an empty note, which the UI shows as "belum dicatat".
func annotateSegments(devices []models.TargetAvailability, incidents []models.Incident) {
	byTarget := make(map[string][]models.Incident, len(incidents))
	for _, inc := range incidents {
		byTarget[inc.TargetID] = append(byTarget[inc.TargetID], inc)
	}
	for i := range devices {
		dev := &devices[i]
		list := byTarget[dev.TargetID]
		for j := range dev.Segments {
			seg := &dev.Segments[j]
			if seg.Status != "down" {
				continue
			}
			var best *models.Incident
			for k := range list {
				inc := &list[k]
				if !incidentOverlaps(*inc, *seg) {
					continue
				}
				if best == nil || inc.UpdatedAt.After(best.UpdatedAt) {
					best = inc
				}
			}
			if best == nil {
				continue
			}
			id := best.ID
			seg.IncidentID = &id
			seg.RFO = best.RFO
			if best.SoF != nil {
				seg.SoF = *best.SoF
			}
		}
	}
}

// incidentOverlaps reports whether [inc.started,inc.ended) intersects the span.
// An ongoing incident has no end and overlaps anything after its start.
func incidentOverlaps(inc models.Incident, seg models.AvailabilitySegment) bool {
	if !inc.StartedAt.Before(seg.End) {
		return false
	}
	return inc.EndedAt == nil || inc.EndedAt.After(seg.Start)
}

// AvailabilityAt returns the availability breakdown for a single target only,
// so an RFO report measures just the device the incident belongs to.
func (s *MetricService) AvailabilityAt(ctx context.Context, corporateID, targetID string, from, to time.Time) (models.TargetAvailability, error) {
	return s.db.TargetAvailability(ctx, corporateID, targetID, from, to)
}

// TrafficUsage integrates interface traffic rates into byte totals over the
// filter's window, limited to the given ifIndex values (all interfaces when
// empty).
func (s *MetricService) TrafficUsage(ctx context.Context, f models.MetricFilter, interfaces []string) ([]models.TrafficUsage, error) {
	return s.db.TrafficUsage(ctx, f, interfaces)
}

// TrafficPeakP95 returns the raw-sample peak and P95 per interface series for
// the traffic PDF report, keyed "metric|ifIndex" (see models.TrafficPeakP95BySeries).
func (s *MetricService) TrafficPeakP95(ctx context.Context, f models.MetricFilter, interfaces []string) (map[string]models.TrafficPeakP95, error) {
	return s.db.TrafficPeakP95BySeries(ctx, f, interfaces)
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
