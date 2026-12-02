package models

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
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
// A request without bucket_seconds gets the automatic bucket (see
// autoBucketFor); an explicit one is honoured but never allowed below the
// auto value, because a finer bucket than the range can carry only inflates the
// response. Buckets under 10 minutes snap up to whole minutes so labels read as
// 1m/5m instead of 2s/11s.
func effectiveBucket(from, to time.Time, requested int) int64 {
	auto := autoBucketFor(to.Sub(from))
	if requested <= 0 {
		return auto
	}
	if int64(requested) > auto {
		return int64(requested)
	}
	return auto
}

// autoBucketFor is the bucket the API uses when the client asks for none, and
// the floor for every explicit request. The frontend used to pick 60s up to 6h
// and 300s beyond; that choice was dropped so the server owns it, but the
// 300s step is kept because a 24h window at 60s returns ~28 MB for a 23-metric
// target while 300s returns the same curve in 4 MB.
func autoBucketFor(span time.Duration) int64 {
	bucket := int64(1)
	if span > 0 {
		bucket = int64(math.Ceil(span.Seconds() / maxPointsPerSeries))
		if bucket < 1 {
			bucket = 1
		}
	}
	if bucket < 600 {
		bucket = ((bucket + 59) / 60) * 60
	}
	if span > 6*time.Hour && bucket < 300 {
		bucket = 300
	}
	return bucket
}

// Availability interval: a sample's 0/1 state holds until the next sample but
// never longer than 2x the target's current interval. Beyond that the gap is
// unknown, because a poll that never wrote a row cannot be distinguished from
// an outage. After the last sample the rest of the range is unknown too.
//
// Target interval history is not stored, so target.IntervalSeconds is only a
// heuristic: if the cadence changed, a gap may be misclassified. Callers must
// treat unknown as "not observed", never as up or down.
const (
	defaultAvailabilityInterval = 300 * time.Second
	availabilityGapFactor       = 2
)

// AvailabilitySummary is device-time: durations add up across devices, so the
// aggregate is "seconds of one device being up/down", not an average of percents.
type AvailabilitySummary struct {
	UpSeconds       int64    `json:"up_seconds"`
	DownSeconds     int64    `json:"down_seconds"`
	UnknownSeconds  int64    `json:"unknown_seconds"`
	ObservedSeconds int64    `json:"observed_seconds"`
	CoveragePct     float64  `json:"coverage_pct"`
	DowntimePct     *float64 `json:"downtime_pct"`
}

// AvailabilitySegment is one down/unknown span inside [from,to). Up spans are
// only summed into the summary so the list grows with status transitions, not
// with the number of samples.
type AvailabilitySegment struct {
	Status string    `json:"status"`
	Start  time.Time `json:"start"`
	End    time.Time `json:"end"`
}

// TargetAvailability is one device's status breakdown over the range plus the// metadata the UI needs to render it without a second target fetch.
type TargetAvailability struct {
	TargetID string                `json:"target_id"`
	Name     string                `json:"name"`
	Host     string                `json:"host"`
	Kind     string                `json:"kind"`
	Segments []AvailabilitySegment `json:"segments"`
	AvailabilitySummary
}

// AvailabilityReport is the full range response. RangeSeconds is wall-clock
// range length; summary coverage divides observed device-time by
// RangeSeconds * len(Devices).
type AvailabilityReport struct {
	From         time.Time            `json:"from"`
	To           time.Time            `json:"to"`
	RangeSeconds int64                `json:"range_seconds"`
	Devices      []TargetAvailability `json:"devices"`
	Total        AvailabilitySummary  `json:"total"`
}

type upSample struct {
	ts time.Time
	up bool
}

// Availability segments icmp.up samples over [from,to) for every target in
// scope, including targets with no samples (full unknown). corporateID scopes
// both the target list and the metric rows, so metadata cannot leak across
// corporates. The caller already validates/caps the range.
func (s *DB) Availability(ctx context.Context, corporateID string, from, to time.Time) (AvailabilityReport, error) {
	report := AvailabilityReport{From: from.UTC(), To: to.UTC()}
	if !to.After(from) {
		return report, nil
	}
	report.RangeSeconds = int64(to.Sub(from) / time.Second)
	report.Devices = make([]TargetAvailability, 0)

	targets, err := s.listTargets(ctx, corporateID)
	if err != nil {
		return report, err
	}
	if len(targets) == 0 {
		return report, nil
	}

	query, scoped := availabilitySamplesQuery(corporateID)
	args := []any{from, to}
	if scoped {
		args = append(args, corporateID)
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return report, err
	}
	defer rows.Close()

	byTarget := make(map[string][]upSample)
	for rows.Next() {
		var id string
		var ts time.Time
		var value float64
		if err := rows.Scan(&id, &ts, &value); err != nil {
			return report, err
		}
		byTarget[id] = append(byTarget[id], upSample{ts: ts, up: value >= 0.5})
	}
	if err := rows.Err(); err != nil {
		return report, err
	}

	for _, t := range targets {
		report.Devices = append(report.Devices, targetAvailability(t, byTarget[t.ID], from, to, report.RangeSeconds))
	}
	devTotal := report.RangeSeconds * int64(len(report.Devices))
	report.Total.CoveragePct = percent(report.Total.ObservedSeconds, devTotal)
	report.Total.DowntimePct = downtimePercent(report.Total.UpSeconds, report.Total.DownSeconds)
	return report, nil
}

// TargetAvailability measures a single target over [from,to) for RFO reports,
// so one incident's downtime does not include other devices. corporateID scopes
// the sample query and returns ErrNotFound when the target is another
// corporate's. An out-of-range/invalid window returns a zero summary.
func (s *DB) TargetAvailability(ctx context.Context, corporateID, targetID string, from, to time.Time) (TargetAvailability, error) {
	t, err := s.GetTarget(ctx, targetID)
	if err != nil {
		return TargetAvailability{}, err
	}
	if corporateID != "" && (t.CorporateID == nil || *t.CorporateID != corporateID) {
		return TargetAvailability{}, ErrNotFound
	}
	if !to.After(from) {
		return TargetAvailability{TargetID: t.ID, Name: t.Name, Host: targetHost(t), Kind: string(t.Kind)}, nil
	}

	query, scoped := availabilitySamplesQueryForTarget(targetID, corporateID)
	args := []any{from, to, targetID}
	if scoped {
		args = append(args, corporateID)
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return TargetAvailability{}, err
	}
	defer rows.Close()

	var samples []upSample
	for rows.Next() {
		var id string
		var ts time.Time
		var value float64
		if err := rows.Scan(&id, &ts, &value); err != nil {
			return TargetAvailability{}, err
		}
		samples = append(samples, upSample{ts: ts, up: value >= 0.5})
	}
	if err := rows.Err(); err != nil {
		return TargetAvailability{}, err
	}

	rangeSeconds := int64(to.Sub(from) / time.Second)
	return targetAvailability(t, samples, from, to, rangeSeconds), nil
}

// targetAvailability builds one device's breakdown from its (normalized)
// samples. Shared by the report loop and the single-target RFO path so both
// apply the same unknown/down rules.
func targetAvailability(t Target, raw []upSample, from, to time.Time, rangeSeconds int64) TargetAvailability {
	samples := normalizeSamples(raw)
	spans := walkStatus(samples, from, to, availabilityInterval(t))
	var up, down time.Duration
	for _, span := range spans {
		switch span.status {
		case "up":
			up += span.end.Sub(span.start)
		case "down":
			down += span.end.Sub(span.start)
		}
	}
	upSec := int64(up / time.Second)
	downSec := int64(down / time.Second)
	observed := upSec + downSec
	unknown := rangeSeconds - observed
	if unknown < 0 {
		unknown = 0
	}
	return TargetAvailability{
		TargetID: t.ID,
		Name:     t.Name,
		Host:     targetHost(t),
		Kind:     string(t.Kind),
		Segments: availabilitySegments(spans),
		AvailabilitySummary: AvailabilitySummary{
			UpSeconds:       upSec,
			DownSeconds:     downSec,
			UnknownSeconds:  unknown,
			ObservedSeconds: observed,
			CoveragePct:     percent(observed, rangeSeconds),
			DowntimePct:     downtimePercent(upSec, downSec),
		},
	}
}

// availabilitySamplesQuery fetches one sample before `from` per target (to
// establish the initial state at the range boundary) plus every in-range sample.
// The union is ordered per target so the Go segmenter sees a timeline. $1/$2 are
// from/to, $3 is corporateID when scoped.
func availabilitySamplesQuery(corporateID string) (string, bool) {
	scope := ""
	scoped := corporateID != ""
	if scoped {
		scope = "\n\t\t\t  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)"
	}
	return fmt.Sprintf(`
		SELECT target_id, ts, value FROM (
			SELECT DISTINCT ON (target_id) target_id, ts, value
			FROM metrics
			WHERE metric = 'icmp.up'
			  AND ts < $1::timestamptz%s
			ORDER BY target_id, ts DESC
		) prior
		UNION ALL
		SELECT target_id, ts, value
		FROM metrics
		WHERE metric = 'icmp.up'
		  AND ts >= $1::timestamptz AND ts < $2::timestamptz%s
		ORDER BY target_id, ts`, scope, scope), scoped
}

// availabilitySamplesQueryForTarget is the single-target variant used by RFO
// reports. $1/$2 are from/to, $3 is the target id, and the corporate scope is
// $4 when set. It avoids scanning every corporate's samples for one device.
func availabilitySamplesQueryForTarget(targetID, corporateID string) (string, bool) {
	scope := ""
	scoped := corporateID != ""
	if scoped {
		scope = "\n\t\t\t  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $4::uuid)"
	}
	return fmt.Sprintf(`
		SELECT target_id, ts, value FROM (
			SELECT DISTINCT ON (target_id) target_id, ts, value
			FROM metrics
			WHERE metric = 'icmp.up'
			  AND target_id = $3::uuid
			  AND ts < $1::timestamptz%s
			ORDER BY target_id, ts DESC
		) prior
		UNION ALL
		SELECT target_id, ts, value
		FROM metrics
		WHERE metric = 'icmp.up'
		  AND target_id = $3::uuid
		  AND ts >= $1::timestamptz AND ts < $2::timestamptz%s
		ORDER BY target_id, ts`, scope, scope), scoped
}

// normalizeSamples sorts by time and drops duplicate timestamps (keeping the
// last value), so the segmenter can assume a strictly increasing timeline.
func normalizeSamples(samples []upSample) []upSample {
	if len(samples) < 2 {
		return samples
	}
	sort.SliceStable(samples, func(i, j int) bool { return samples[i].ts.Before(samples[j].ts) })
	out := samples[:1]
	for _, s := range samples[1:] {
		if s.ts.Equal(out[len(out)-1].ts) {
			out[len(out)-1] = s
			continue
		}
		out = append(out, s)
	}
	return out
}

// statusSpan is one contiguous up/down/unknown span produced by walking the
// sample timeline. The walker is the single source of both the summary
// durations and the exposed down/unknown segments, so they cannot disagree.
type statusSpan struct {
	status string
	start  time.Time
	end    time.Time
}

// walkStatus walks the sample timeline and returns spans that exactly tile
// [from,to). Every part not covered by a sample within 2x interval is unknown.
func walkStatus(samples []upSample, from, to time.Time, interval time.Duration) []statusSpan {
	if !to.After(from) {
		return nil
	}
	if interval <= 0 {
		interval = defaultAvailabilityInterval
	}
	maxGap := time.Duration(availabilityGapFactor) * interval
	var spans []statusSpan
	cursor := from
	for i, s := range samples {
		start := s.ts
		if start.Before(from) {
			start = from
		}
		// No sample exists before the range and the first observation is up:
		// attribute the leading gap to up instead of unknown. A device that is
		// healthy now should read as 100% for the day, not lose its bar to the
		// minutes before polling/data started. Only backfill up — never invent
		// downtime for an unobserved leading window.
		if i == 0 && s.up {
			start = from
		}
		if !start.Before(to) {
			break
		}
		end := s.ts.Add(maxGap)
		if end.After(to) {
			end = to
		}
		if i+1 < len(samples) {
			if next := samples[i+1].ts; next.Before(end) {
				end = next
			}
		} else if s.up {
			// Last observation is up and nothing follows: extend to the range end
			// so a device that is healthy now reads as 100% instead of losing its
			// bar to the lag since the final poll. Never extend down this way —
			// a silent device must stay capped at 2x and then unknown.
			end = to
		}
		if start.Before(cursor) {
			start = cursor
		}
		// Anything between the previous span and this sample's start is a gap
		// longer than 2x interval: unobserved, so unknown.
		if start.After(cursor) {
			spans = append(spans, statusSpan{status: "unknown", start: cursor, end: start})
		}
		if !end.After(start) {
			continue
		}
		status := "down"
		if s.up {
			status = "up"
		}
		spans = append(spans, statusSpan{status: status, start: start, end: end})
		cursor = end
	}
	if cursor.Before(to) {
		spans = append(spans, statusSpan{status: "unknown", start: cursor, end: to})
	}
	return spans
}

// availabilitySegments exposes only the down/unknown spans the UI lists,
// merging adjacent same-status spans. Up spans stay in the summary only.
func availabilitySegments(spans []statusSpan) []AvailabilitySegment {
	out := make([]AvailabilitySegment, 0)
	for _, span := range spans {
		if span.status == "up" {
			continue
		}
		if n := len(out); n > 0 && out[n-1].Status == span.status && out[n-1].End.Equal(span.start) {
			out[n-1].End = span.end
			continue
		}
		out = append(out, AvailabilitySegment{
			Status: span.status,
			Start:  span.start.UTC(),
			End:    span.end.UTC(),
		})
	}
	return out
}

// segmentStatus walks the sample timeline and returns how long the device was
// up and down inside [from,to). Unknown is the leftover range time.
func segmentStatus(samples []upSample, from, to time.Time, interval time.Duration) (up, down time.Duration) {
	for _, span := range walkStatus(samples, from, to, interval) {
		switch span.status {
		case "up":
			up += span.end.Sub(span.start)
		case "down":
			down += span.end.Sub(span.start)
		}
	}
	return up, down
}

// availabilityInterval uses the cadence the poller actually applies.
func availabilityInterval(t Target) time.Duration {
	if t.IntervalSeconds <= 0 {
		return defaultAvailabilityInterval
	}
	return time.Duration(t.IntervalSeconds) * time.Second
}

// targetHost extracts the configured host (icmp/snmp). Script targets have none.
func targetHost(t Target) string {
	var cfg struct {
		Host string `json:"host"`
	}
	if len(t.Config) > 0 {
		_ = json.Unmarshal(t.Config, &cfg)
	}
	return cfg.Host
}

// percent rounds to two decimals; only percentages are rounded, durations stay
// integer seconds.
func percent(part, whole int64) float64 {
	if whole <= 0 {
		return 0
	}
	return math.Round(float64(part)/float64(whole)*10000) / 100
}

// downtimePercent divides by observed time only, so unknown time is excluded.
// Null when nothing was observed instead of a misleading 0%.
func downtimePercent(up, down int64) *float64 {
	observed := up + down
	if observed <= 0 {
		return nil
	}
	v := math.Round(float64(down)/float64(observed)*10000) / 100
	return &v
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
