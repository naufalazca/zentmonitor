package models

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Problem is one disturbance in the problem-only log. A row stays open (and its
// occurrences grow) while the same fingerprint keeps recurring; a clean poll or
// an idle app problem sets ResolvedAt.
type Problem struct {
	ID          string     `json:"id"`
	Source      string     `json:"source"`
	Kind        string     `json:"kind"`
	Severity    string     `json:"severity"`
	Fingerprint string     `json:"fingerprint"`
	TargetID    *string    `json:"target_id"`
	TargetName  *string    `json:"target_name"`
	Message     string     `json:"message"`
	Detail      string     `json:"detail"`
	Occurrences int        `json:"occurrences"`
	FirstSeen   time.Time  `json:"first_seen"`
	LastSeen    time.Time  `json:"last_seen"`
	ResolvedAt  *time.Time `json:"resolved_at"`
}

type ProblemInput struct {
	Source      string
	Kind        string
	Severity    string
	Fingerprint string
	TargetID    *string
	Message     string
	Detail      string
}

// ProblemFilter narrows a problem-list read. Empty strings mean "any"; Status
// is "open" (default), "resolved", or "all".
type ProblemFilter struct {
	Source   string
	Severity string
	Status   string
	TargetID string
	From     *time.Time
	To       *time.Time
	Limit    int
	Offset   int
}

// ProblemPage is one page plus the counts the UI shows in its filter tabs.
type ProblemPage struct {
	Items      []Problem `json:"items"`
	Total      int       `json:"total"`
	OpenPoller int       `json:"open_poller"`
	OpenApp    int       `json:"open_app"`
}

// target_name is a snapshot written at record time, so a row outlives its
// target: target_id becomes NULL on delete and the join then finds nothing.
const problemCols = `p.id, p.source, p.kind, p.severity, p.fingerprint,
	p.target_id, COALESCE(NULLIF(p.target_name, ''), t.name), p.message, p.detail, p.occurrences,
	p.first_seen, p.last_seen, p.resolved_at`

// RecordProblem inserts or bumps the open row for a fingerprint. The partial
// index on (fingerprint) WHERE resolved_at IS NULL is the conflict target; a
// resolved row does not block a fresh insert for the next disturbance.
// created is true only for a fresh open row (occurrences back at 1), which is
// the one moment a push notification should fire.
func (s *DB) RecordProblem(ctx context.Context, in ProblemInput) (created bool, targetName string, err error) {
	err = s.pool.QueryRow(ctx, `
		INSERT INTO problems (source, kind, severity, fingerprint, target_id, target_name, message, detail)
		VALUES ($1, $2, $3, $4, $5,
		        COALESCE((SELECT name FROM targets WHERE id = $5::uuid), ''), $6, $7)
		ON CONFLICT (fingerprint) WHERE resolved_at IS NULL
		DO UPDATE SET occurrences = problems.occurrences + 1,
		              last_seen   = now(),
		              message     = EXCLUDED.message,
		              detail      = EXCLUDED.detail,
		              severity    = EXCLUDED.severity,
		              target_name = COALESCE(NULLIF(EXCLUDED.target_name, ''), problems.target_name)
		RETURNING occurrences = 1, COALESCE(target_name, '')`,
		in.Source, in.Kind, in.Severity, in.Fingerprint, in.TargetID, in.Message, in.Detail).
		Scan(&created, &targetName)
	return created, targetName, err
}

// ResolveTargetProblems closes every open poller problem of one target. It is
// called after a clean poll cycle, so recovery is observed, not assumed.
func (s *DB) ResolveTargetProblems(ctx context.Context, targetID string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE problems
		   SET resolved_at = now()
		 WHERE target_id = $1::uuid
		   AND source = 'poller'
		   AND resolved_at IS NULL`, targetID)
	return err
}

// ListProblems returns one page of problems newest-first plus the open counts
// per source for the tab badges.
func (s *DB) ListProblems(ctx context.Context, f ProblemFilter) (ProblemPage, error) {
	status := f.Status
	if status == "" {
		status = "open"
	}
	query := `SELECT ` + problemCols + `, count(*) OVER() AS total
		FROM problems p
		LEFT JOIN targets t ON t.id = p.target_id
		WHERE true`
	args := []any{}
	add := func(cond string, v any) {
		args = append(args, v)
		query += fmt.Sprintf(" AND "+cond, len(args))
	}
	switch status {
	case "open":
		query += " AND p.resolved_at IS NULL"
	case "resolved":
		query += " AND p.resolved_at IS NOT NULL"
	}
	if f.Source != "" {
		add("p.source = $%d", f.Source)
	}
	if f.Severity != "" {
		add("p.severity = $%d", f.Severity)
	}
	if f.TargetID != "" {
		add("p.target_id = $%d::uuid", f.TargetID)
	}
	if f.From != nil {
		add("p.last_seen >= $%d", *f.From)
	}
	if f.To != nil {
		add("p.last_seen < $%d", *f.To)
	}
	args = append(args, f.Limit, f.Offset)
	query += fmt.Sprintf(" ORDER BY p.last_seen DESC, p.id LIMIT $%d OFFSET $%d", len(args)-1, len(args))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return ProblemPage{}, err
	}
	defer rows.Close()

	page := ProblemPage{Items: make([]Problem, 0)}
	var total int64
	for rows.Next() {
		var p Problem
		if err := rows.Scan(&p.ID, &p.Source, &p.Kind, &p.Severity, &p.Fingerprint,
			&p.TargetID, &p.TargetName, &p.Message, &p.Detail, &p.Occurrences,
			&p.FirstSeen, &p.LastSeen, &p.ResolvedAt, &total); err != nil {
			return ProblemPage{}, err
		}
		page.Items = append(page.Items, p)
	}
	if err := rows.Err(); err != nil {
		return ProblemPage{}, err
	}
	page.Total = int(total)

	var openPoller, openApp int64
	if err := s.pool.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE source = 'poller'),
		       count(*) FILTER (WHERE source = 'app')
		  FROM problems
		 WHERE resolved_at IS NULL`).Scan(&openPoller, &openApp); err != nil {
		return ProblemPage{}, err
	}
	page.OpenPoller, page.OpenApp = int(openPoller), int(openApp)
	return page, nil
}

// PurgeResolvedProblems deletes resolved rows older than the cutoff. Open rows
// are never purged: they are still the current state of a target.
func (s *DB) PurgeResolvedProblems(ctx context.Context, olderThan time.Time) (int64, error) {
	tag, err := s.pool.Exec(ctx, `
		DELETE FROM problems
		 WHERE resolved_at IS NOT NULL
		   AND resolved_at < $1`, olderThan)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// ResolveStaleProblems closes app problems that have not recurred before the
// cutoff. App failures carry no explicit recovery signal, so silence after a
// full day is the closest honest approximation; poller rows resolve on a clean
// poll instead and must not be touched here.
func (s *DB) ResolveStaleProblems(ctx context.Context, source string, idleBefore time.Time) (int64, error) {
	tag, err := s.pool.Exec(ctx, `
		UPDATE problems
		   SET resolved_at = now()
		 WHERE source = $1
		   AND resolved_at IS NULL
		   AND last_seen < $2`, source, idleBefore)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// NormalizeProblemFilter clamps list parameters into a sane range. Unknown enum
// values are rejected so a typo cannot silently return everything.
func NormalizeProblemFilter(f ProblemFilter) (ProblemFilter, error) {
	f.Source = strings.TrimSpace(f.Source)
	f.Severity = strings.TrimSpace(f.Severity)
	f.Status = strings.TrimSpace(f.Status)

	switch f.Source {
	case "", "poller", "app":
	default:
		return f, fmt.Errorf("invalid source")
	}
	switch f.Severity {
	case "", "warning", "error", "critical":
	default:
		return f, fmt.Errorf("invalid severity")
	}
	switch f.Status {
	case "", "open", "resolved", "all":
	default:
		return f, fmt.Errorf("invalid status")
	}
	if f.Status == "" {
		f.Status = "open"
	}
	if f.Limit <= 0 || f.Limit > 100 {
		f.Limit = 25
	}
	if f.Offset < 0 {
		f.Offset = 0
	}
	return f, nil
}

// lastUpSampleQuery reads the newest icmp.up sample for one target, but only
// when it is recent: a stale down sample from an earlier outage must not confirm
// a fresh single miss. $1 is the target id, $2 the window in seconds.
func lastUpSampleQuery() string {
	return `
		SELECT value
		FROM metrics
		WHERE target_id = $1::uuid
		  AND metric = 'icmp.up'
		  AND ts > now() - ($2::int * interval '1 second')
		ORDER BY ts DESC
		LIMIT 1`
}

// LastUpSample returns the newest icmp.up value for targetID inside window.
// ok is false when the target has no sample that recent.
func (s *DB) LastUpSample(ctx context.Context, targetID string, window time.Duration) (value float64, ok bool, err error) {
	err = s.pool.QueryRow(ctx, lastUpSampleQuery(), targetID, int(window.Seconds())).Scan(&value)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	return value, true, nil
}
