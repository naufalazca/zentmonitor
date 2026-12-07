package models

import (
	"fmt"
	"os"
	"strings"
	"time"
)

// deleteCaggSeriesSQL removes the aggregate rows of one target's series.
//
// The materialization is a table, not a view: deleting raw rows does not touch
// it. Without this, removing an interface from a target left its aggregate rows
// behind for good, and a long-range chart kept drawing a port that no longer
// exists. Measured on the live DB after an interface removal: 449 orphan rows
// across 7 metrics x 35 ifIndexes, invisible because the refresh window (1 day)
// only rewrites the recent part and the orphans were older than that.
//
// series_id IS the ifIndex for interface metrics (see seriesIdentityExpr), so the
// same id list deletes both layers. The table name comes from the catalogue at
// call time because a cagg's materialization hypertable is named by TimescaleDB
// and changes when the view is recreated (it moved from _materialized_hypertable_14
// to _15 when 00018 rebuilt the view).
const deleteCaggSeriesSQL = `
	DELETE FROM %s
	WHERE target_id = $1 AND series_id = ANY($2)`

// caggBucketSeconds is the resolution of metrics_5m. Every bucket requested from
// the cagg must be a multiple of it, otherwise one aggregate row would be split
// across two requested buckets and the point count would silently double. The
// router rounds UP, which also keeps points/range under maxPointsPerSeries.
const caggBucketSeconds int64 = 300

// caggMinSpanEnv turns the router on. Unset or unparsable = every range stays on
// raw, i.e. exactly the behaviour before the cagg existed. Deploying with the
// flag unset is how the router ships without changing anything, and clearing it
// again is the rollback: no migration, no rebuild.
const caggMinSpanEnv = "METRICS_CAGG_MIN_SPAN"

// errorCounterMetrics are stored as cumulative counters whose plotted value is a
// per-sample lag() delta. A continuous aggregate cannot express that, so stats
// must stay on raw whenever one of these is requested.
var errorCounterMetrics = []string{"ifInErrors", "ifOutErrors"}

// caggMinSpan reads the flag on every call instead of caching it: os.Getenv is a
// map lookup on an already-built environ, and caching costs the ability to turn
// a range on or off without a restart (and makes the behaviour untestable —
// sync.Once froze the first test's value for every later one).
func caggMinSpan() time.Duration {
	v := strings.TrimSpace(os.Getenv(caggMinSpanEnv))
	if v == "" {
		return 0
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		// A bad value disables the router instead of failing the request: a typo
		// must never take the metrics API down.
		return 0
	}
	return d
}

// caggEligible reports whether this filter's window is long enough that the 5m
// aggregate should answer instead of raw. Short ranges stay on raw: the cagg is
// not materialized that close to now and raw is already fast there.
func caggEligible(f MetricFilter) bool {
	minimum := caggMinSpan()
	if minimum <= 0 {
		return false
	}
	from, to := f.window()
	return to.Sub(from) >= minimum
}

// caggBucket is effectiveBucket's twin for the cagg path: same auto/manual
// decision, then rounded up to a multiple of the aggregate's resolution. It is
// the single source of truth for both the SQL and the advertised header.
func caggBucket(span time.Duration, requested int) int64 {
	b := autoBucketFor(span)
	if int64(requested) > b {
		b = int64(requested)
	}
	if b <= caggBucketSeconds {
		return caggBucketSeconds
	}
	return ((b + caggBucketSeconds - 1) / caggBucketSeconds) * caggBucketSeconds
}

// caggHourlyBucketSeconds is the resolution of metrics_1h.
const caggHourlyBucketSeconds int64 = 3600

// caggHourlyMinSpanEnv turns the hourly layer on. Independent of the 5m flag so
// the hourly layer can be enabled, measured and disabled on its own — the plan's
// step 9 is "build it and repeat the cycle", not "swap everything at once".
const caggHourlyMinSpanEnv = "METRICS_CAGG_HOURLY_MIN_SPAN"

// caggHourlyMinSpan reads the flag on every call, same reasoning as caggMinSpan.
func caggHourlyMinSpan() time.Duration {
	v := strings.TrimSpace(os.Getenv(caggHourlyMinSpanEnv))
	if v == "" {
		return 0
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		return 0
	}
	return d
}

// caggSource picks the relation that should answer this request.
type caggSource int

const (
	sourceRaw caggSource = iota
	source5m
	source1h
)

// pickCaggSource is the whole router: one decision, three outcomes.
//
// The hourly layer only answers when the requested bucket is a multiple of an
// hour. That is not a style choice — a 1500 s bucket (the 30-day default) straddles
// hour boundaries 96 times a day, and reading the hour-aligned layer with it
// produced 2224 wrong values out of 4554 compared. When the requested bucket is not
// hour-aligned the 5m layer answers instead, which is always exact.
func pickCaggSource(f MetricFilter) (caggSource, int64) {
	from, to := f.window()
	span := to.Sub(from)
	if h := caggHourlyMinSpan(); h > 0 && span >= h {
		if b := caggBucket(span, f.BucketSeconds); b%caggHourlyBucketSeconds == 0 {
			return source1h, b
		}
	}
	if caggEligible(f) {
		return source5m, caggBucket(span, f.BucketSeconds)
	}
	return sourceRaw, 0
}

// caggStatsSplit decides how a stats request is divided between the two paths.
//
// ok=false means "run raw for everything": the caller asked only for cumulative
// counters, whose stats are a per-sample lag() rate the aggregate cannot express.
// Otherwise rest is answered by the cagg and counters, when non-nil, is the
// raw-only remainder. An UNFILTERED request ("every metric") is still splittable —
// the cagg branch excludes the two counters itself — because running all of raw
// for a 7-day card cost 4.6 s measured, and unfiltered is the common case.
func caggStatsSplit(f MetricFilter) (rest MetricFilter, counters *MetricFilter, ok bool) {
	names := metricNames(f.Metric)
	if len(names) == 0 {
		out := f
		out.Metric = strings.Join(errorCounterMetrics, ",")
		return f, &out, true
	}
	var keep, raw []string
	for _, name := range names {
		if isErrorCounter(name) {
			raw = append(raw, name)
		} else {
			keep = append(keep, name)
		}
	}
	if len(keep) == 0 {
		return f, nil, false
	}
	rest = f
	rest.Metric = strings.Join(keep, ",")
	if len(raw) == 0 {
		return rest, nil, true
	}
	out := f
	out.Metric = strings.Join(raw, ",")
	return rest, &out, true
}

// isErrorCounter reports whether a metric is stored as a cumulative counter whose
// plotted value is a per-sample delta.
func isErrorCounter(name string) bool {
	for _, c := range errorCounterMetrics {
		if name == c {
			return true
		}
	}
	return false
}

// statsNeedsRaw reports whether a stats request asks only for cumulative counters
// (or for every metric, which includes them) and must be computed from raw rows.
func statsNeedsRaw(f MetricFilter) bool {
	_, _, ok := caggStatsSplit(f)
	return !ok
}

// caggBucketKey groups whole aggregate rows into one requested bucket. The bucket
// column is already aligned to caggBucketSeconds, and the requested bucket is a
// multiple of it, so integer division never straddles a row.
func caggBucketKey(bucketArg string) string {
	return fmt.Sprintf("(trunc(extract(epoch FROM bucket))::bigint / GREATEST(%s::bigint, 1))", bucketArg)
}

// buildCaggMetricsQuery mirrors buildMetricsQuery exactly, reading the aggregate
// instead of raw rows.
//
// The requested window rarely ends on a bucket boundary, and the point for that
// last partial bucket must contain only samples up to `to`. The aggregate only
// knows whole 5m buckets, so the boundary bucket is read from raw: without this, a
// window ending at 12:00 reported a final point at 12:04:57 — five minutes of data
// from the future. Everything strictly before the boundary comes from the cagg.
func buildCaggMetricsQuery(f MetricFilter) (string, []any, error) {
	return buildCaggMetricsQueryOn("metrics_5m", f)
}

// buildCaggMetricsQueryOn is buildCaggMetricsQuery against either layer.
func buildCaggMetricsQueryOn(table string, f MetricFilter) (string, []any, error) {
	if f.Limit <= 0 || f.Limit > 20000 {
		f.Limit = 5000
	}
	where, args, err := buildMetricsWhereOn(f, "bucket")
	if err != nil {
		return "", nil, err
	}
	from, to := f.window()
	bucket := caggBucket(to.Sub(from), f.BucketSeconds)
	cut := to.Truncate(time.Duration(bucket) * time.Second).UTC()

	bucketArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, bucket)
	cutArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, cut)
	limitArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, f.Limit)

	// Same predicate with the time column swapped, so the boundary slice cannot
	// drift from the rest of the filter. `bucket <= $to` becomes `ts <= $to`,
	// which is what clamps the future sample out.
	rawWhere := strings.ReplaceAll(where, "bucket >= ", "ts >= ")
	rawWhere = strings.ReplaceAll(rawWhere, "bucket <= ", "ts <= ")

	query := fmt.Sprintf(`
		SELECT target_id, metric, value, labels, ts
		FROM (
			SELECT target_id, metric,
				(array_agg(last_v ORDER BY bucket DESC))[1] AS value,
				(array_agg(labels_txt ORDER BY bucket DESC))[1]::jsonb AS labels,
				max(last_ts) AS ts,
				ROW_NUMBER() OVER (
					PARTITION BY target_id, metric, series_id
					ORDER BY max(last_ts) DESC
				) AS rn
			FROM (
				SELECT target_id, metric, series_id, last_v, labels_txt, last_ts, bucket
				FROM %[8]s
				WHERE %[1]s AND bucket < %[3]s
				UNION ALL
				SELECT target_id, metric, %[6]s AS series_id,
					(array_agg(value ORDER BY ts DESC))[1] AS last_v,
					(array_agg(labels::text ORDER BY ts DESC))[1] AS labels_txt,
					max(ts) AS last_ts,
					%[7]s AS bucket
				FROM metrics
				WHERE %[5]s AND ts >= %[3]s
				GROUP BY target_id, metric, %[6]s
			) u
			GROUP BY target_id, metric, series_id,
				(trunc(extract(epoch FROM bucket))::bigint / GREATEST(%[2]s::bigint, 1))
		) t
		WHERE rn <= %[4]s
		ORDER BY ts DESC`,
		where, bucketArg, cutArg, limitArg, rawWhere, seriesIdentityExpr(), cutArg, table)
	return query, args, nil
}

// buildCaggStatsQuery mirrors buildStatsQuery over the aggregate: collapse each
// requested bucket to its newest value (the point the chart draws), then take
// min/max/avg/count across those buckets. Stats describe the drawn line, so the
// boundary rule must match the point query exactly — otherwise the card counts a
// bucket the chart never drew (measured: count 937 on a 936-bucket line).
func buildCaggStatsQuery(f MetricFilter) (string, []any, error) {
	return buildCaggStatsQueryOn("metrics_5m", f)
}

// buildCaggStatsQueryOn is the same query against either aggregate layer. The
// columns are identical by construction (00019 rolls 5m up into 1h with the same
// names and the same last_v/last_ts semantics), so the only thing that changes is
// the relation name.
func buildCaggStatsQueryOn(table string, f MetricFilter) (string, []any, error) {
	where, args, err := buildMetricsWhereOn(f, "bucket")
	if err != nil {
		return "", nil, err
	}
	from, to := f.window()
	bucket := caggBucket(to.Sub(from), f.BucketSeconds)
	cut := to.Truncate(time.Duration(bucket) * time.Second).UTC()

	bucketArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, bucket)
	cutArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, cut)

	rawWhere := strings.ReplaceAll(where, "bucket >= ", "ts >= ")
	rawWhere = strings.ReplaceAll(rawWhere, "bucket <= ", "ts <= ")

	// Same boundary rule as the point query: the partial bucket at `to` is taken
	// from raw, otherwise the card counts one bucket the chart never drew and
	// every series reports count 937 against the line's 936 buckets.
	query := fmt.Sprintf(`
		SELECT metric, series_id,
			min(v) AS min, max(v) AS max, avg(v) AS avg, count(*) AS count
		FROM (
			SELECT metric, series_id,
				(array_agg(last_v ORDER BY bucket DESC))[1] AS v
			FROM (
				SELECT target_id, metric, series_id, last_v, bucket
				FROM %[6]s
				WHERE %[1]s AND bucket < %[3]s
					AND metric NOT IN ('ifInErrors','ifOutErrors')
				UNION ALL
				SELECT target_id, metric, %[5]s AS series_id,
					(array_agg(value ORDER BY ts DESC))[1] AS last_v,
					%[3]s AS bucket
				FROM metrics
				WHERE %[4]s AND ts >= %[3]s
					AND metric NOT IN ('ifInErrors','ifOutErrors')
				GROUP BY target_id, metric, %[5]s
			) u
			GROUP BY metric, series_id,
				(trunc(extract(epoch FROM bucket))::bigint / GREATEST(%[2]s::bigint, 1))
		) b
		GROUP BY metric, series_id`, where, bucketArg, cutArg, rawWhere, seriesIdentityExpr(), table)
	return query, args, nil
}
