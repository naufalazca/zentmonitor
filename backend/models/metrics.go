package models

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
)

func (s *DB) InsertMetrics(ctx context.Context, metrics []Metric) error {
	if len(metrics) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for _, m := range metrics {
		labels := m.Labels
		if labels == nil {
			labels = map[string]any{}
		}
		lb, err := json.Marshal(labels)
		if err != nil {
			return err
		}
		ts := m.TS
		if ts.IsZero() {
			ts = time.Now()
		}
		batch.Queue(`INSERT INTO metrics (target_id, metric, value, labels, ts) VALUES ($1,$2,$3,$4,$5)`,
			m.TargetID, m.Metric, m.Value, lb, ts)
	}
	br := s.pool.SendBatch(ctx, batch)
	defer br.Close()
	for range metrics {
		if _, err := br.Exec(); err != nil {
			return err
		}
	}
	return br.Close()
}

type MetricFilter struct {
	TargetID string
	Metric   string
	From     time.Time
	To       time.Time
	Limit    int
}

func (s *DB) QueryMetrics(ctx context.Context, f MetricFilter) ([]Metric, error) {
	if f.Limit <= 0 || f.Limit > 5000 {
		f.Limit = 1000
	}
	rows, err := s.pool.Query(ctx, `
		SELECT target_id, metric, value, labels, ts
		FROM metrics
		WHERE ($1 = '' OR target_id::text = $1)
		  AND ($2 = '' OR metric = $2)
		  AND ($3::timestamptz IS NULL OR ts >= $3)
		  AND ($4::timestamptz IS NULL OR ts <= $4)
		ORDER BY ts DESC
		LIMIT $5`,
		f.TargetID, f.Metric, nullableTime(f.From), nullableTime(f.To), f.Limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMetrics(rows)
}

func (s *DB) LatestMetrics(ctx context.Context, targetID string) ([]Metric, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT ON (metric, labels) target_id, metric, value, labels, ts
		FROM metrics
		WHERE ($1 = '' OR target_id::text = $1)
		ORDER BY metric, labels, ts DESC`,
		targetID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMetrics(rows)
}

func scanMetrics(rows pgx.Rows) ([]Metric, error) {
	out := make([]Metric, 0)
	for rows.Next() {
		var m Metric
		var labels []byte
		if err := rows.Scan(&m.TargetID, &m.Metric, &m.Value, &labels, &m.TS); err != nil {
			return nil, err
		}
		if len(labels) > 0 {
			_ = json.Unmarshal(labels, &m.Labels)
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func nullableTime(t time.Time) any {
	if t.IsZero() {
		return nil
	}
	return t
}
