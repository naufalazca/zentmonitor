package models

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// latestWindow bounds LatestMetrics to recent rows. The UI calls it every 10s
// from three pages, so it must not grow with total history: a series silent
// longer than this is reported absent (status "unknown") instead of forcing a
// scan over every row ever written.
//
// DISTINCT ON (target_id, metric, labels) cannot use an index for the dedupe
// (jsonb has no cheap ordering), so cost is linear in rows-in-window, not in
// series count. Measured on 9 targets at a 60s poll: 15m = 23ms, 30m = 50ms,
// 2h = 242ms. Every target polls at 60s, so 15m still leaves a 15x margin
// before a live series could look silent — and a target that died 20 minutes
// ago now correctly reports "unknown" instead of echoing its last value.
const latestWindow = "15 minutes"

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
	// CorporateID scopes the query to one corporate's targets (client role).
	// Empty means no scope (global roles).
	CorporateID   string
	From          time.Time
	To            time.Time
	Limit         int
	BucketSeconds int
}

// maxPointsPerSeries is the number of buckets a ranged query may return per
// series. Raw points would be 8640 per series at 24h on a 10s scrape, so the
// window is bucketed down instead of truncated (truncating silently showed less
// time than the label claimed).
const maxPointsPerSeries = 2000

// A ranged query must always carry a window: without one the plan cannot prune
// chunks/index ranges and the caller pays for full history. Default matches the
// shortest graph range; the cap keeps a bad caller from scanning months.
const (
	defaultRange = time.Hour
	maxRange     = 30 * 24 * time.Hour
)

// window defaults and caps the query window. Shared by the query builder and
// the controller so the advertised effective bucket matches the real bucket.
func (f MetricFilter) window() (from, to time.Time) {
	to = f.To
	if to.IsZero() {
		to = time.Now()
	}
	from = f.From
	if from.IsZero() {
		from = to.Add(-defaultRange)
	}
	if to.Sub(from) > maxRange {
		from = to.Add(-maxRange)
	}
	return from, to
}

// EffectiveBucketSeconds is the bucket the query will actually use. The
// controller advertises it so the UI can show a clamped interval instead of
// pretending a finer bucket than the point budget allows.
func (f MetricFilter) EffectiveBucketSeconds() int64 {
	from, to := f.window()
	return effectiveBucket(from, to, f.BucketSeconds)
}

// effectiveBucket never returns more than maxPointsPerSeries points/range.
// Requested 0 means the historic 60s default. Buckets under 10 minutes snap up
// to whole minutes so labels read as 1m/5m instead of 2s/11s.
func effectiveBucket(from, to time.Time, requested int) int64 {
	if requested <= 0 {
		requested = 60
	}
	minBucket := int64(1)
	if span := to.Sub(from); span > 0 {
		minBucket = int64(math.Ceil(span.Seconds() / maxPointsPerSeries))
		if minBucket < 1 {
			minBucket = 1
		}
	}
	if minBucket < 600 {
		minBucket = ((minBucket + 59) / 60) * 60
	}
	if int64(requested) > minBucket {
		return int64(requested)
	}
	return minBucket
}

// DailyAvailability is one device's uptime fraction for one UTC day, derived
// from icmp.up samples (value is strictly 0/1, so avg is the uptime fraction).
// It is not a Metric: there is no per-series value, just a day aggregate, so it
// bypasses withDisplay.
type DailyAvailability struct {
	TargetID        string    `json:"target_id"`
	Day             time.Time `json:"day"`
	UpRatio         float64   `json:"up_ratio"`
	AvailabilityPct float64   `json:"availability_pct"`
	Samples         int       `json:"samples"`
}

// DailyAvailability groups icmp.up samples per target per UTC day over [from,to].
// corporateID, when set, scopes to one corporate's targets (client role); an
// empty id reads every target (global roles). The window is capped by maxRange
// so a bad caller cannot scan all history. Script targets never emit icmp.up, so
// they drop out naturally.
func (s *DB) DailyAvailability(ctx context.Context, corporateID string, from, to time.Time) ([]DailyAvailability, error) {
	if to.IsZero() {
		to = time.Now()
	}
	if from.IsZero() {
		from = to.Add(-defaultRange)
	}
	if to.Sub(from) > maxRange {
		from = to.Add(-maxRange)
	}

	query, scoped := dailyAvailabilityQuery(corporateID)
	args := []any{from, to}
	if scoped {
		args = append(args, corporateID)
	}

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]DailyAvailability, 0)
	for rows.Next() {
		var a DailyAvailability
		if err := rows.Scan(&a.TargetID, &a.Day, &a.UpRatio, &a.Samples); err != nil {
			return nil, err
		}
		a.AvailabilityPct = a.UpRatio * 100
		out = append(out, a)
	}
	return out, rows.Err()
}

// dailyAvailabilityQuery builds the per-day icmp.up aggregate. scoped=true means
// the caller must bind corporateID as $3 (target_id subquery), matching the
// corporateScope pattern used elsewhere. $1/$2 are always from/to.
func dailyAvailabilityQuery(corporateID string) (string, bool) {
	scope := ""
	scoped := corporateID != ""
	if scoped {
		scope = "\n\t\t  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)"
	}
	// Truncate in UTC, not the DB session timezone: a non-UTC session would
	// split a single UTC day at the local midnight into two buckets, yielding
	// two rows per target for one calendar day. AT TIME ZONE round-trips back to
	// a timestamptz (UTC midnight) and works on every PG version.
	return fmt.Sprintf(`
		SELECT target_id,
		       date_trunc('day', ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS day,
		       round(avg(value)::numeric, 4)::float8 AS up_ratio,
		       count(*) AS samples
		FROM metrics
		WHERE metric = 'icmp.up'
		  AND ts >= $1::timestamptz AND ts < $2::timestamptz%s
		GROUP BY target_id, day
		ORDER BY day, target_id`, scope), scoped
}

func (s *DB) QueryMetrics(ctx context.Context, f MetricFilter) ([]Metric, error) {
	query, args, err := buildMetricsQuery(f)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMetrics(rows)
}

// buildMetricsQuery emits only the clauses the caller actually needs. The old
// fixed shape wrapped every filter in `$n IS NULL OR ...`, which stops the
// planner from using the index for a known target and (under the generic plan
// pgx prepares) falls back to a wide ts-only bitmap scan: measured 106ms vs
// 36ms for one target over 24h. Time bounds are mandatory (defaulted/capped
// here) for the same reason.
//
// The body stays a group-by: array_agg/DISTINCT ON were benchmarked against
// this on 24h across all targets (DISTINCT ON 711ms vs 206ms), because the
// bucket arithmetic is not sortable by the index and DISTINCT ON needs an extra
// sort. Bucket = range/240 caps each series at 240 points.
// buildMetricsWhere builds the target/corporate/metric/time predicate shared by
// the point query and the stats query. $1..$n are bound through add so both
// callers continue argument numbering after it.
func buildMetricsWhere(f MetricFilter) (string, []any, error) {
	target, err := nullableUUID(f.TargetID)
	if err != nil {
		return "", nil, err
	}
	from, to := f.window()

	args := []any{}
	where := []string{}
	add := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	if target != nil {
		where = append(where, "target_id = "+add(target)+"::uuid")
	}
	if corp := f.CorporateID; corp != "" {
		where = append(where, "target_id IN (SELECT id FROM targets WHERE corporate_id = "+add(corp)+"::uuid)")
	}
	if names := metricNames(f.Metric); len(names) > 0 {
		where = append(where, "metric = ANY("+add(names)+"::text[])")
	}
	where = append(where, "ts >= "+add(from)+"::timestamptz", "ts <= "+add(to)+"::timestamptz")
	return strings.Join(where, " AND "), args, nil
}

func buildMetricsQuery(f MetricFilter) (string, []any, error) {
	if f.Limit <= 0 || f.Limit > 20000 {
		f.Limit = 5000
	}
	where, args, err := buildMetricsWhere(f)
	if err != nil {
		return "", nil, err
	}
	from, to := f.window()
	bucket := effectiveBucket(from, to, f.BucketSeconds)
	bucketArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, bucket)
	limitArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, f.Limit)

	// rn is a per-series cap, not a global one: a global LIMIT ordered by ts
	// would silently drop whole series on a busy target.
	query := fmt.Sprintf(`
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
			WHERE %[1]s
			GROUP BY target_id, metric, labels,
				floor(extract(epoch FROM ts) / GREATEST(%[2]s::bigint, 1))
		) t
		WHERE rn <= %[3]s
		ORDER BY ts DESC`, where, bucketArg, limitArg)
	return query, args, nil
}

// seriesIdentityExpr mirrors the frontend's series identity so a stats row maps
// back to exactly one plotted line: interfaces key on ifIndex (ignoring the
// name label), OLT series key on pon_id/onu_id, named gauges (storage, disks)
// key on their name, and single-series metrics use an empty id.
func seriesIdentityExpr() string {
	return `CASE
		WHEN labels ? 'ifIndex' THEN labels->>'ifIndex'
		WHEN labels ? 'pon_id' THEN (labels->>'pon_id') || '|' || COALESCE(labels->>'onu_id','') || '|' || metric
		WHEN labels ? 'name' THEN labels->>'name'
		ELSE ''
	END`
}

// SeriesStats is the min/avg/max of one series over the queried window, computed
// from raw rows so the UI never has to approximate peaks from bucketed points.
type SeriesStats struct {
	Metric   string  `json:"metric"`
	SeriesID string  `json:"series_id"`
	Min      float64 `json:"min"`
	Max      float64 `json:"max"`
	Avg      float64 `json:"avg"`
	Count    int64   `json:"count"`
}

// QueryStats aggregates each series over the same filter as QueryMetrics.
// Error counters are still raw cumulative values in storage, so their per-sample
// rate is derived with LAG (each sample's delta over the previous one) to match
// how the chart plots them; every other metric is already a rate or a gauge.
func (s *DB) QueryStats(ctx context.Context, f MetricFilter) ([]SeriesStats, error) {
	query, args, err := buildStatsQuery(f)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SeriesStats, 0)
	for rows.Next() {
		var st SeriesStats
		if err := rows.Scan(&st.Metric, &st.SeriesID, &st.Min, &st.Max, &st.Avg, &st.Count); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// buildStatsQuery is split out from QueryStats so its SQL shape can be tested
// without a database (the window functions and grouping are the fragile part).
func buildStatsQuery(f MetricFilter) (string, []any, error) {
	where, args, err := buildMetricsWhere(f)
	if err != nil {
		return "", nil, err
	}
	identity := seriesIdentityExpr()
	query := fmt.Sprintf(`
		SELECT metric, series_id,
			min(v) AS min, max(v) AS max, avg(v) AS avg, count(*) AS count
		FROM (
			SELECT target_id, metric, %[1]s AS series_id, ts,
				CASE WHEN metric IN ('ifInErrors','ifOutErrors')
					THEN (CASE WHEN value >= lag(value) OVER w
						THEN value - lag(value) OVER w ELSE value END)
						/ NULLIF(extract(epoch FROM (ts - lag(ts) OVER w)), 0)
					ELSE value END AS v
			FROM metrics
			WHERE %[2]s
			WINDOW w AS (PARTITION BY target_id, metric, %[1]s ORDER BY ts)
		) s
		WHERE v IS NOT NULL
		GROUP BY metric, series_id`, identity, where)
	return query, args, nil
}

// metricNames splits the CSV filter and drops empties, so `metric=` (or a
// trailing comma) is "no filter" instead of an empty-string series match.
func metricNames(csv string) []string {
	parts := strings.Split(csv, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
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
	return s.LatestMetricsScoped(ctx, targetID, "")
}

// LatestMetricsScoped narrows the latest-value query to one corporate when
// corporateID is set (client role). Empty corporateID returns global results.
func (s *DB) LatestMetricsScoped(ctx context.Context, targetID, corporateID string) ([]Metric, error) {
	target, err := nullableUUID(targetID)
	if err != nil {
		return nil, err
	}
	// Two shapes instead of `$1 IS NULL OR target_id = $1`: the OR wrapper
	// prevents an index scan on target_id and forces a generic plan, and this
	// runs every 10s from three pages. Without a target the ts index bounds the
	// 2h window instead.
	var rows pgx.Rows
	switch {
	case corporateID != "":
		// Clients always carry a corporate scope; fold it into the predicate so
		// a client cannot read another corporate's series by guessing target ids.
		if target == nil {
			rows, err = s.pool.Query(ctx, `
				SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
				FROM metrics
				WHERE ts >= now() - $1::interval
				  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $2::uuid)
				ORDER BY target_id, metric, labels, ts DESC`,
				latestWindow, corporateID)
		} else {
			rows, err = s.pool.Query(ctx, `
				SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
				FROM metrics
				WHERE target_id = $1::uuid
				  AND ts >= now() - $2::interval
				  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)
				ORDER BY target_id, metric, labels, ts DESC`,
				target, latestWindow, corporateID)
		}
	case target == nil:
		rows, err = s.pool.Query(ctx, `
			SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
			FROM metrics
			WHERE ts >= now() - $1::interval
			ORDER BY target_id, metric, labels, ts DESC`,
			latestWindow)
	default:
		rows, err = s.pool.Query(ctx, `
			SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
			FROM metrics
			WHERE target_id = $1::uuid
			  AND ts >= now() - $2::interval
			ORDER BY target_id, metric, labels, ts DESC`,
			target, latestWindow)
	}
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
