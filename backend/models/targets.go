package models

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var ErrNotFound = errors.New("not found")

// ErrInvalidTargetID reports a malformed target filter, so callers can answer
// 400 instead of surfacing the ::uuid cast failure as a 500.
var ErrInvalidTargetID = errors.New("invalid target_id")

const targetCols = `id, name, kind, config, interval_seconds, timeout_seconds, enabled, created_at`

func (s *DB) ListTargets(ctx context.Context) ([]Target, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+targetCols+` FROM targets ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanTargets(rows)
}

func (s *DB) GetTarget(ctx context.Context, id string) (Target, error) {
	row := s.pool.QueryRow(ctx, `SELECT `+targetCols+` FROM targets WHERE id = $1`, id)
	t, err := scanTarget(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

func (s *DB) CreateTarget(ctx context.Context, t Target) (Target, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO targets (name, kind, config, interval_seconds, timeout_seconds, enabled)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING `+targetCols,
		t.Name, t.Kind, []byte(t.Config), t.IntervalSeconds, t.TimeoutSeconds, t.Enabled)
	return scanTarget(row)
}

func (s *DB) UpdateTarget(ctx context.Context, t Target) (Target, error) {
	row := s.pool.QueryRow(ctx, `
		UPDATE targets
		SET name=$1, kind=$2, config=$3, interval_seconds=$4, timeout_seconds=$5, enabled=$6
		WHERE id=$7
		RETURNING `+targetCols,
		t.Name, t.Kind, []byte(t.Config), t.IntervalSeconds, t.TimeoutSeconds, t.Enabled, t.ID)
	out, err := scanTarget(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrNotFound
	}
	return out, err
}

func (s *DB) DeleteTarget(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM targets WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func scanTarget(row pgx.Row) (Target, error) {
	var t Target
	var cfg []byte
	err := row.Scan(&t.ID, &t.Name, &t.Kind, &cfg, &t.IntervalSeconds, &t.TimeoutSeconds, &t.Enabled, &t.CreatedAt)
	t.Config = cfg
	return t, err
}

func scanTargets(rows pgx.Rows) ([]Target, error) {
	out := make([]Target, 0)
	for rows.Next() {
		var t Target
		var cfg []byte
		if err := rows.Scan(&t.ID, &t.Name, &t.Kind, &cfg, &t.IntervalSeconds, &t.TimeoutSeconds, &t.Enabled, &t.CreatedAt); err != nil {
			return nil, err
		}
		t.Config = cfg
		out = append(out, t)
	}
	return out, rows.Err()
}
