package models

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// IncidentAction is one entry in the team's response log for an incident:
// what was done, by whom, optionally with a photo stored in the R2 bucket.
type IncidentAction struct {
	ID         string    `json:"id"`
	IncidentID string    `json:"incident_id"`
	Action     string    `json:"action"`
	PhotoKey   *string   `json:"photo_key"`
	DoneBy     *string   `json:"done_by"`
	DoneByName *string   `json:"done_by_name"`
	CreatedAt  time.Time `json:"created_at"`
}

const incidentActionCols = `a.id, a.incident_id, a.action, a.photo_key, a.done_by, u.username, a.created_at`

// incidentActionsQuery lists one incident's actions chronologically; ties on
// created_at break by id so the order is stable. scoped selects one action
// within the incident; the WHERE predicate is appended before ORDER BY.
// Extracted as a pure function so it stays testable without a database,
// mirroring incidentsOverlapQuery.
func incidentActionsQuery(scoped bool) string {
	query := `
		SELECT ` + incidentActionCols + `
		FROM incident_actions a
		LEFT JOIN users u ON u.id = a.done_by
		WHERE a.incident_id = $1`
	if scoped {
		query += ` AND a.id = $2`
	}
	return query + `
		ORDER BY a.created_at, a.id`
}

// ListIncidentActions returns all actions of one incident, oldest first.
func (s *DB) ListIncidentActions(ctx context.Context, incidentID string) ([]IncidentAction, error) {
	rows, err := s.pool.Query(ctx, incidentActionsQuery(false), incidentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]IncidentAction, 0)
	for rows.Next() {
		act, err := scanIncidentAction(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, act)
	}
	return out, rows.Err()
}

// GetIncidentAction loads one action, scoped to its incident so a caller
// cannot reach an action belonging to another incident.
func (s *DB) GetIncidentAction(ctx context.Context, incidentID, actionID string) (IncidentAction, error) {
	query := incidentActionsQuery(true)
	act, err := scanIncidentAction(s.pool.QueryRow(ctx, query, incidentID, actionID))
	if errors.Is(err, pgx.ErrNoRows) {
		return IncidentAction{}, ErrNotFound
	}
	return act, err
}

// CreateIncidentAction appends one action to the incident's log. userID may be
// nil when the actor is unknown; done_by stays NULL in that case.
func (s *DB) CreateIncidentAction(ctx context.Context, incidentID, action string, userID *string) (IncidentAction, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO incident_actions (incident_id, action, done_by)
		VALUES ($1, $2, $3)
		RETURNING id, incident_id, action, photo_key, done_by,
			(SELECT username FROM users WHERE id = incident_actions.done_by), created_at`,
		incidentID, action, userID)
	return scanIncidentAction(row)
}

// UpdateIncidentActionPhoto attaches (or replaces) the R2 object key of the
// action's photo. Scoped to the incident like every other lookup.
func (s *DB) UpdateIncidentActionPhoto(ctx context.Context, incidentID, actionID, photoKey string) (IncidentAction, error) {
	act, err := scanIncidentAction(s.pool.QueryRow(ctx, `
		UPDATE incident_actions a
		SET photo_key = $3
		WHERE a.id = $2 AND a.incident_id = $1
		RETURNING id, incident_id, action, photo_key, done_by,
			(SELECT username FROM users WHERE id = a.done_by), created_at`,
		incidentID, actionID, photoKey))
	if errors.Is(err, pgx.ErrNoRows) {
		return IncidentAction{}, ErrNotFound
	}
	return act, err
}

// DeleteIncidentAction removes one action, scoped to its incident.
func (s *DB) DeleteIncidentAction(ctx context.Context, incidentID, actionID string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM incident_actions WHERE id = $2 AND incident_id = $1`, incidentID, actionID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func scanIncidentAction(row pgx.Row) (IncidentAction, error) {
	var act IncidentAction
	err := row.Scan(&act.ID, &act.IncidentID, &act.Action, &act.PhotoKey, &act.DoneBy,
		&act.DoneByName, &act.CreatedAt)
	return act, err
}
