package services

import (
	"context"
	"strings"
	"time"

	"zentmonitor/models"
)

// IncidentService records operator RFO notes tied to explicit outage windows.
type IncidentService struct {
	db *models.DB
}

func NewIncidentService(db *models.DB) *IncidentService {
	return &IncidentService{db: db}
}

// List returns incidents overlapping [from,to), scoped to one corporate when
// corporateID is set (client role).
func (s *IncidentService) List(ctx context.Context, corporateID string, from, to time.Time) ([]models.Incident, error) {
	return s.db.ListIncidents(ctx, corporateID, from, to)
}

// Get returns one incident by id. Corporate scope is enforced by the caller
// through the target's corporate_id, since the incident itself only carries a
// target_id.
func (s *IncidentService) Get(ctx context.Context, id string) (models.Incident, error) {
	return s.db.GetIncident(ctx, id)
}

// Create validates the window, authorizes the target, then stores the incident.
func (s *IncidentService) Create(ctx context.Context, in models.IncidentInput, corporateID string) (models.Incident, error) {
	in, err := normalizeIncident(in, true)
	if err != nil {
		return models.Incident{}, err
	}
	if err := s.authorizeTarget(ctx, in.TargetID, corporateID); err != nil {
		return models.Incident{}, err
	}
	return s.db.CreateIncident(ctx, in)
}

// Update changes an existing incident's RFO and times, including closing an
// ongoing outage. The target is immutable, so target_id is not part of the
// update; corporateID scopes the write.
func (s *IncidentService) Update(ctx context.Context, id string, in models.IncidentInput, corporateID string) (models.Incident, error) {
	in, err := normalizeIncident(in, false)
	if err != nil {
		return models.Incident{}, err
	}
	return s.db.UpdateIncident(ctx, id, in, corporateID)
}

// authorizeTarget rejects a missing target and enforces corporate scope so a
// submitted target_id cannot reach another corporate.
func (s *IncidentService) authorizeTarget(ctx context.Context, targetID, corporateID string) error {
	t, err := s.db.GetTarget(ctx, targetID)
	if err != nil {
		return err
	}
	if corporateID == "" {
		return nil
	}
	if t.CorporateID == nil || *t.CorporateID != corporateID {
		return models.ErrNotFound
	}
	return nil
}

// normalizeIncident trims the RFO, requires a non-empty note, normalizes times
// to UTC, and enforces ended_at >= started_at. requiresTarget is false on
// update, where the target is immutable and not part of the payload.
func normalizeIncident(in models.IncidentInput, requiresTarget bool) (models.IncidentInput, error) {
	in.TargetID = strings.TrimSpace(in.TargetID)
	in.RFO = strings.TrimSpace(in.RFO)
	if requiresTarget && in.TargetID == "" {
		return in, &ValidationError{"target_id required"}
	}
	if in.RFO == "" {
		return in, &ValidationError{"rfo required"}
	}
	if in.StartedAt.IsZero() {
		return in, &ValidationError{"started_at required"}
	}
	in.StartedAt = in.StartedAt.UTC()
	if in.EndedAt != nil {
		end := in.EndedAt.UTC()
		if end.Before(in.StartedAt) {
			return in, &ValidationError{"ended_at must not be before started_at"}
		}
		in.EndedAt = &end
	}
	// Segment of Fault: optional, but a chosen vendor only makes sense when
	// the faulted segment is the vendor's.
	in.SoF = strings.TrimSpace(in.SoF)
	if in.SoF != "" {
		if !validSoF[in.SoF] {
			return in, &ValidationError{"sof must be kita, vendor or pelanggan"}
		}
		if in.SoF == "vendor" && (in.VendorID == nil || strings.TrimSpace(*in.VendorID) == "") {
			return in, &ValidationError{"vendor_id required when sof is vendor"}
		}
	}
	if in.VendorID != nil {
		trimmed := strings.TrimSpace(*in.VendorID)
		if trimmed == "" {
			in.VendorID = nil
		} else {
			in.VendorID = &trimmed
		}
	}
	return in, nil
}

// validSoF lists the selectable fault segments.
var validSoF = map[string]bool{"kita": true, "vendor": true, "pelanggan": true}
