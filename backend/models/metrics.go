package models

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// latestWindow bounds LatestMetrics to recent rows. The UI calls it every 10s
// from three pages, so it must not grow with total history: a series silent
// longer than this is reported absent (status "unknown") instead of forcing a
// scan over every row ever written. Two hours is 120x the 60s default interval.
const latestWindow = "2 hours"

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
	for range metrics {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return err
		}
	}
	return br.Close()
}

// DeleteInterfaceMetrics removes every metric row of a target whose labels
// carry one of the given ifIndexes. Returns the number of rows deleted.
func (s *DB) DeleteInterfaceMetrics(ctx context.Context, targetID string, ifIndexes []string) (int64, error) {
	if len(ifIndexes) == 0 {
		return 0, nil
	}
	tag, err := s.pool.Exec(ctx,
		`DELETE FROM metrics WHERE target_id = $1 AND labels->>'ifIndex' = ANY($2)`,
		targetID, ifIndexes)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

type MetricFilter struct {
	TargetID string
	Metric   string
	From     time.Time
	To       time.Time
	Limit    int
}

// maxPointsPerSeries is the number of buckets a ranged query may return per
// series. The graph UI asks for a 1h/6h/24h window; raw points would be 8640
// per series at 24h on a 10s scrape, so the window is bucketed down instead of
// truncated (truncating silently showed less time than the label claimed).
const maxPointsPerSeries = 240

func (s *DB) QueryMetrics(ctx context.Context, f MetricFilter) ([]Metric, error) {
	if f.Limit <= 0 || f.Limit > 5000 {
		f.Limit = 1000
	}
	target, err := nullableUUID(f.TargetID)
	if err != nil {
		return nil, err
	}
	// floor(epoch/bucket) is plain-Postgres arithmetic, so the range still works
	// on a stock PG fallback where time_bucket() does not exist.
	bucket := int64(0)
	if f.To.After(f.From) {
		if b := f.To.Sub(f.From) / maxPointsPerSeries; b > time.Second {
			bucket = int64(b.Seconds())
		}
	}
	rows, err := s.pool.Query(ctx, `
		SELECT target_id, metric, value, labels, ts
		FROM (
			SELECT target_id, metric,
				(array_agg(value ORDER BY ts DESC))[1] AS value,
				labels,
				max(ts) AS ts,
				ROW_NUMBER() OVER (
					PARTITION BY target_id, metric, labels
					ORDER BY max(ts) DESC
				) AS rn
			FROM metrics
			WHERE ($1::uuid IS NULL OR target_id = $1::uuid)
			  AND ($2 = '' OR metric = ANY(string_to_array($2, ',')))
			  AND ($3::timestamptz IS NULL OR ts >= $3)
			  AND ($4::timestamptz IS NULL OR ts <= $4)
			GROUP BY target_id, metric, labels,
				floor(extract(epoch FROM ts) / GREATEST($6, 1))
		) t
		WHERE rn <= $5
		ORDER BY ts DESC`,
		target, f.Metric, nullableTime(f.From), nullableTime(f.To), f.Limit, bucket)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMetrics(rows)
}

// nullableUUID turns an empty target filter into SQL NULL and rejects a
// malformed id before it reaches the ::uuid cast.
func nullableUUID(id string) (any, error) {
	if id == "" {
		return nil, nil
	}
	u, err := uuid.Parse(id)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidTargetID, err)
	}
	return u.String(), nil
}

func (s *DB) LatestMetrics(ctx context.Context, targetID string) ([]Metric, error) {
	target, err := nullableUUID(targetID)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
		FROM metrics
		WHERE ($1::uuid IS NULL OR target_id = $1::uuid)
		  AND ts >= now() - $2::interval
		ORDER BY target_id, metric, labels, ts DESC`,
		target, latestWindow)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ms, err := scanMetrics(rows)
	if err != nil {
		return nil, err
	}
	return dedupeInterfaceSeries(ms), nil
}

// dedupeInterfaceSeries collapses interface metrics that differ only by the
// "name" label. Adding the interface name label changes the label set, so the
// DISTINCT ON (metric, labels) query above can return both an old (nameless)
// and a new (named) series for the same ifIndex. Keep the freshest row so the
// API returns one clean series per interface.
func dedupeInterfaceSeries(ms []Metric) []Metric {
	best := make(map[string]Metric, len(ms))
	order := make([]string, 0, len(ms))
	for _, m := range ms {
		key := m.TargetID + "|" + m.Metric + "|" + string(mustJSON(m.Labels))
		if v, ok := m.Labels["ifIndex"]; ok {
			key = m.TargetID + "|" + m.Metric + "|if|" + fmt.Sprint(v)
		}
		cur, seen := best[key]
		if !seen {
			order = append(order, key)
		}
		if !seen || m.TS.After(cur.TS) {
			best[key] = m
		}
	}
	out := make([]Metric, 0, len(order))
	for _, k := range order {
		out = append(out, best[k])
	}
	return out
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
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
