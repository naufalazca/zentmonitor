package models

import (
	"strings"
	"testing"
	"time"
)

// Default (env unset) must be byte-identical to today's raw path: the router is
// installed but advertises nothing. This is the guard that keeps step 5 a no-op.
func TestCaggRouterDisabledByDefault(t *testing.T) {
	t.Setenv("METRICS_CAGG_MIN_SPAN", "")

	from := time.Unix(1000, 0).UTC()
	to := from.Add(30 * 24 * time.Hour)
	q, args, err := buildMetricsQuery(MetricFilter{
		TargetID: "f8bbf7d4-1e38-4739-943d-908fccd29602",
		From:     from,
		To:       to,
	})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(q, "metrics_5m") {
		t.Fatalf("disabled router must not touch the cagg:\n%s", q)
	}
	if len(args) != 5 { // target, from, to, bucket, limit
		t.Fatalf("arg count changed: %#v", args)
	}
	if got := (MetricFilter{From: from, To: to}).EffectiveBucketSeconds(); got%300 != 0 {
		// sanity only: the raw path's own bucket is unchanged by this feature
		t.Logf("raw bucket %ds (unchanged by router)", got)
	}
}

// Enabled: a long range is served from the cagg, and the advertised bucket must
// equal the bucket the SQL actually uses — and be a multiple of the cagg bucket,
// or a 5m aggregate row would straddle two requested buckets.
func TestCaggRouterLongRange(t *testing.T) {
	t.Setenv("METRICS_CAGG_MIN_SPAN", "168h")

	to := time.Unix(1800000000, 0).UTC()
	from := to.Add(-30 * 24 * time.Hour)
	f := MetricFilter{TargetID: "f8bbf7d4-1e38-4739-943d-908fccd29602", From: from, To: to}

	q, _, err := buildMetricsQuery(f)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(q, "metrics_5m") {
		t.Fatalf("30d range must be served from the cagg:\n%s", q)
	}
	if !strings.Contains(q, "FROM metrics_5m") {
		t.Fatalf("cagg query lost its source:\n%s", q)
	}
	if !strings.Contains(q, "UNION ALL") {
		t.Fatalf("the boundary bucket must be unioned from raw:\n%s", q)
	}
	b := f.EffectiveBucketSeconds()
	if b%300 != 0 {
		t.Fatalf("cagg bucket must be a multiple of 300s, got %d", b)
	}
	if !strings.Contains(q, "GREATEST($4::bigint, 1)") {
		t.Fatalf("bucket must be the 4th argument (target, from, to, bucket, cut, limit):\n%s", q)
	}
	// the partial bucket at `to` must be clamped by raw, or the last point lands
	// in the future (measured: a 12:00 window reported a point at 12:04:57)
	if !strings.Contains(q, "FROM metrics\n") {
		t.Fatalf("the boundary bucket must be read from raw:\n%s", q)
	}
	if !strings.Contains(q, "ts >= $5") {
		t.Fatalf("raw boundary branch must start at the cut, not at the window start:\n%s", q)
	}
}

// A short range must stay on raw even when the router is on: the cagg is not
// materialized that close to now, and raw is fast there anyway.
func TestCaggRouterShortRangeStaysRaw(t *testing.T) {
	t.Setenv("METRICS_CAGG_MIN_SPAN", "168h")

	to := time.Unix(1800000000, 0).UTC()
	f := MetricFilter{From: to.Add(-2 * time.Hour), To: to}
	q, _, err := buildMetricsQuery(f)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(q, "metrics_5m") {
		t.Fatalf("2h range must stay on raw:\n%s", q)
	}
}

// Stats for the two cumulative error counters need a per-sample lag(), which a
// continuous aggregate cannot express. A mixed filter must be SPLIT: the counters
// go to raw, everything else to the cagg, and the card still shows every series.
func TestCaggStatsSplitsCountersFromCagg(t *testing.T) {
	t.Setenv("METRICS_CAGG_MIN_SPAN", "168h")

	to := time.Unix(1800000000, 0).UTC()
	base := MetricFilter{From: to.Add(-30 * 24 * time.Hour), To: to}

	// counter-only: no cagg gain available, so it must not pretend otherwise
	only := base
	only.Metric = "ifInErrors"
	if _, _, ok := caggStatsSplit(only); ok {
		t.Fatal("counter-only stats must not claim a cagg path")
	}
	if !statsNeedsRaw(only) {
		t.Fatal("counter stats must be flagged as needing raw")
	}

	// mixed: split into a cagg subset and a raw subset
	mixed := base
	mixed.Metric = "ifInOctets,ifInErrors,hrProcessorLoad"
	rest, counters, ok := caggStatsSplit(mixed)
	if !ok {
		t.Fatal("mixed filter must be splittable")
	}
	if rest.Metric != "ifInOctets,hrProcessorLoad" {
		t.Fatalf("cagg subset wrong: %q", rest.Metric)
	}
	if counters == nil || counters.Metric != "ifInErrors" {
		t.Fatalf("counter subset wrong: %#v", counters)
	}
	if q, _, err := buildCaggStatsQuery(rest); err != nil {
		t.Fatal(err)
	} else if !strings.Contains(q, "metrics_5m") || !strings.Contains(q, "sum(sum_v)") || !strings.Contains(q, "sum(n)") {
		t.Fatalf("cagg stats must roll up n/sum_v/min_v/max_v over every sample:\n%s", q)
	} else if strings.Contains(q, "last_v") {
		t.Fatalf("cagg stats must not describe the drawn line:\n%s", q)
	} else if !strings.Contains(q, "labels ? 'ifIndex'") {
		t.Fatalf("raw tail must derive series_id; metrics has no series_id column:\n%s", q)
	}
	if q, _, err := buildStatsQuery(*counters); err != nil {
		t.Fatal(err)
	} else if !strings.Contains(q, "lag(value)") {
		t.Fatalf("counter stats must still derive the rate with lag():\n%s", q)
	}

	// no metric filter = every metric, which includes the counters: the cagg
	// branch answers the rest and only the two counters go to raw
	all := base
	all.Metric = ""
	restAll, countersAll, ok := caggStatsSplit(all)
	if !ok {
		t.Fatal("unfiltered stats should still use the cagg for non-counters")
	}
	if restAll.Metric != "" {
		t.Fatalf("cagg subset must stay unfiltered, got %q", restAll.Metric)
	}
	if countersAll == nil || countersAll.Metric != "ifInErrors,ifOutErrors" {
		t.Fatalf("counter subset wrong: %#v", countersAll)
	}
	if q, _, err := buildCaggStatsQuery(restAll); err != nil {
		t.Fatal(err)
	} else if !strings.Contains(q, "metric NOT IN ('ifInErrors','ifOutErrors')") {
		t.Fatalf("cagg stats must exclude the counters itself:\n%s", q)
	}
}

// TestDeleteInterfacePurgesCagg guards the bug found while backfilling: purging
// only the raw table left aggregate rows of a removed interface in place, so a
// long-range chart kept drawing a port that no longer existed on the device.
func TestDeleteInterfacePurgesCagg(t *testing.T) {
	// The delete must target the materialization table, keyed by series_id, and
	// must name the table through a format placeholder (it is resolved from the
	// catalogue at call time, not hardcoded).
	if !strings.Contains(deleteCaggSeriesSQL, "DELETE FROM %s") {
		t.Fatalf("materialization name must be a format argument:\n%s", deleteCaggSeriesSQL)
	}
	if !strings.Contains(deleteCaggSeriesSQL, "series_id = ANY($2)") {
		t.Fatalf("interfaces are keyed by series_id, not labels:\n%s", deleteCaggSeriesSQL)
	}
	if strings.Contains(deleteCaggSeriesSQL, "labels->>") {
		t.Fatalf("the aggregate has no labels column — it stores labels_txt:\n%s", deleteCaggSeriesSQL)
	}
}

// TestCaggHourlyOnlyForAlignedBuckets is the guard for the constraint that made
// the hourly layer safe to exist: a bucket that does not divide an hour evenly
// must never be read from metrics_1h. Measured before this guard existed: 2224
// wrong values out of 4554 compared at bucket 1500.
func TestCaggHourlyOnlyForAlignedBuckets(t *testing.T) {
	base := MetricFilter{TargetID: "t", From: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
		To: time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)}

	t.Setenv(caggHourlyMinSpanEnv, "24h")
	t.Setenv(caggMinSpanEnv, "24h")

	// 7 days at the default bucket: autoBucketFor gives 360s, caggBucket rounds to
	// 600, which does not divide an hour -> the 5m layer must answer.
	if src, b := pickCaggSource(base); src != source5m {
		t.Fatalf("unaligned bucket %ds must stay on the 5m layer, got src=%v", b, src)
	}

	// Force an hour-aligned bucket: the hourly layer takes over.
	aligned := base
	aligned.BucketSeconds = 3600
	src, b := pickCaggSource(aligned)
	if src != source1h {
		t.Fatalf("bucket 3600 must use the hourly layer, got src=%v b=%d", src, b)
	}
	if b%caggHourlyBucketSeconds != 0 {
		t.Fatalf("hourly bucket must be a multiple of %d, got %d", caggHourlyBucketSeconds, b)
	}

	// With the flag unset the hourly layer is off no matter how aligned the bucket.
	t.Setenv(caggHourlyMinSpanEnv, "")
	if src, _ := pickCaggSource(aligned); src == source1h {
		t.Fatal("hourly layer must be off when its flag is unset")
	}
}

// TestMaxRangeFollowsTheHourlyFlag guards step 10's ordering rule: the ceiling may
// only rise when the layer that can serve it is enabled. A 365-day range served
// from raw would be a full-history scan behind a graph that used to stop at 30.
func TestMaxRangeFollowsTheHourlyFlag(t *testing.T) {
	t.Setenv(caggHourlyMinSpanEnv, "")
	if got := maxRange(); got != rawMaxRange {
		t.Fatalf("ceiling must stay at %v with no hourly layer, got %v", rawMaxRange, got)
	}
	t.Setenv(caggHourlyMinSpanEnv, "24h")
	if got := maxRange(); got != caggMaxRange {
		t.Fatalf("ceiling must rise to %v with the hourly layer, got %v", caggMaxRange, got)
	}
	// And the clamp actually applies: a 2-year request is cut to the ceiling.
	far := MetricFilter{From: time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC),
		To: time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)}
	from, to := far.window()
	if to.Sub(from) > caggMaxRange {
		t.Fatalf("window must be clamped to %v, got %v", caggMaxRange, to.Sub(from))
	}
}
