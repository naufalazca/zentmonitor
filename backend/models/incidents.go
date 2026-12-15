package models

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Incident is an operator-recorded outage for one target. It is independent of
// the polling-derived availability segments: the operator owns both times and
// the reason, and ended_at stays nil while the outage is still ongoing.
type Incident struct {
	ID        string     `json:"id"`
	TargetID  string     `json:"target_id"`
	StartedAt time.Time  `json:"started_at"`
	EndedAt   *time.Time `json:"ended_at"`
	RFO       string     `json:"rfo"`
	// SoF is the Segment of Fault: which party owned the faulted segment.
	// Nil on incidents recorded before the field existed.
	SoF *string `json:"sof"`
	// VendorID snapshots the vendor at fault when SoF is "vendor". Stored on
	// the incident, not joined from the target, because the target's vendor
	// may change after the fact.
	VendorID  *string    `json:"vendor_id"`
	CreatedBy *string    `json:"created_by"`
	UpdatedBy *string    `json:"updated_by"`
	CreatedAt time.Time  `json:"created_at"`
	UpdatedAt time.Time  `json:"updated_at"`
}

// IncidentInput is the writable surface. Times are already validated/normalized
// to UTC by the service; nil EndedAt means the outage is ongoing.
type IncidentInput struct {
	TargetID  string
	StartedAt time.Time
	EndedAt   *time.Time
	RFO       string
	SoF       string
	VendorID  *string
	UserID    *string
}

const incidentCols = `id, target_id, started_at, ended_at, rfo, sof, vendor_id, created_by, updated_by, created_at, updated_at`

// ListIncidents returns incidents overlapping [from,to). Overlap matches the
// plan's definition: started_at < to AND (ended_at IS NULL OR ended_at > from),
// so an ongoing incident is always included. corporateID scopes reads to one
// corporate (client role); empty means global.
func (s *DB) ListIncidents(ctx context.Context, corporateID string, from, to time.Time) ([]Incident, error) {
	query, args := incidentsOverlapQuery(corporateID, from, to)
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Incident, 0)
	for rows.Next() {
		inc, err := scanIncident(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, inc)
	}
	return out, rows.Err()
}

// incidentsOverlapQuery selects incidents overlapping [from,to). Overlap matches
// the plan's definition: started_at < to AND (ended_at IS NULL OR ended_at > from),
// so an ongoing incident is always included. corporateID scopes reads to one
// corporate (client role); empty means global.
func incidentsOverlapQuery(corporateID string, from, to time.Time) (string, []any) {
	query := `
		SELECT ` + incidentCols + `
		FROM incidents
		WHERE started_at < $2::timestamptz
		  AND (ended_at IS NULL OR ended_at > $1::timestamptz)`
	args := []any{from, to}
	if corporateID != "" {
		query += ` AND target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)`
		args = append(args, corporateID)
	}
	query += ` ORDER BY target_id, started_at`
	return query, args
}

// GetIncident loads one incident by id for read-only reporting. Scope is
// enforced by the caller through the target's corporate_id.
func (s *DB) GetIncident(ctx context.Context, id string) (Incident, error) {
	inc, err := scanIncident(s.pool.QueryRow(ctx, `SELECT `+incidentCols+` FROM incidents WHERE id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Incident{}, ErrNotFound
	}
	return inc, err
}

func (s *DB) CreateIncident(ctx context.Context, in IncidentInput) (Incident, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO incidents (target_id, started_at, ended_at, rfo, sof, vendor_id, created_by, updated_by)
		VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7, $7)
		RETURNING `+incidentCols,
		in.TargetID, in.StartedAt, in.EndedAt, in.RFO, in.SoF, in.VendorID, in.UserID)
	inc, err := scanIncident(row)
	if asForeignKeyViolation(err) {
		return Incident{}, ErrNotFound
	}
	return inc, err
}

// UpdateIncident replaces the writable fields, allowing an ongoing incident to
// be closed by setting EndedAt. corporateID (when set) folds target scope into
// the predicate so a scoped caller cannot edit another corporate's incident.
func (s *DB) UpdateIncident(ctx context.Context, id string, in IncidentInput, corporateID string) (Incident, error) {
	query := `
		UPDATE incidents
		SET started_at = $1, ended_at = $2, rfo = $3, sof = NULLIF($4, ''), vendor_id = $5, updated_by = $6, updated_at = now()
		WHERE id = $7`
	args := []any{in.StartedAt, in.EndedAt, in.RFO, in.SoF, in.VendorID, in.UserID, id}
	if corporateID != "" {
		query += ` AND target_id IN (SELECT id FROM targets WHERE corporate_id = $8::uuid)`
		args = append(args, corporateID)
	}
	query += ` RETURNING ` + incidentCols

	inc, err := scanIncident(s.pool.QueryRow(ctx, query, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return Incident{}, ErrNotFound
	}
	return inc, err
}

func scanIncident(row pgx.Row) (Incident, error) {
	var inc Incident
	err := row.Scan(&inc.ID, &inc.TargetID, &inc.StartedAt, &inc.EndedAt, &inc.RFO,
		&inc.SoF, &inc.VendorID, &inc.CreatedBy, &inc.UpdatedBy, &inc.CreatedAt, &inc.UpdatedAt)
	return inc, err
}
