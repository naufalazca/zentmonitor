package models

import (
	"errors"
	"strings"
	"testing"
	"time"
)

// nullableUUID is the trust boundary for the target_id filter: empty means "all
// targets", anything else must parse before it reaches the ::uuid cast (an
// unparseable id must be a 400 at the controller, not a 500 from Postgres).
func TestNullableUUID(t *testing.T) {
	if got, err := nullableUUID(""); got != nil || err != nil {
		t.Fatalf("empty id: got %v, %v; want nil, nil", got, err)
	}
	got, err := nullableUUID("f8bbf7d4-1e38-4739-943d-908fccd29602")
	if err != nil || got != "f8bbf7d4-1e38-4739-943d-908fccd29602" {
		t.Fatalf("valid id: got %v, %v", got, err)
	}
	if _, err := nullableUUID("not-a-uuid"); !errors.Is(err, ErrInvalidTargetID) {
		t.Fatalf("malformed id must map to ErrInvalidTargetID, got %v", err)
	}
}

func TestBuildMetricsQueryShape(t *testing.T) {
	from := time.Unix(1000, 0).UTC()
	to := from.Add(time.Hour)

	q, args, err := buildMetricsQuery(MetricFilter{
		TargetID: "f8bbf7d4-1e38-4739-943d-908fccd29602",
		Metric:   "icmp.up, ifInOctets,, ",
		From:     from,
		To:       to,
		Limit:    50,
	})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(q, "IS NULL OR") {
		t.Fatalf("known filters must not use the OR wrapper:\n%s", q)
	}
	if !strings.Contains(q, "metric = ANY(") {
		t.Fatalf("metric filter missing:\n%s", q)
	}
	names, ok := args[1].([]string)
	if !ok || len(names) != 2 || names[0] != "icmp.up" || names[1] != "ifInOctets" {
		t.Fatalf("metric csv split: got %#v", args[1])
	}

	// No target, no metric, no window: target/metric clauses vanish and the
	// window is defaulted, so the query can never scan unbounded history.
	q, args, err = buildMetricsQuery(MetricFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(q, "target_id =") || strings.Contains(q, "metric = ANY(") {
		t.Fatalf("unfiltered query must not carry target/metric clauses:\n%s", q)
	}
	if len(args) != 4 {
		t.Fatalf("want from,to,bucket,limit args; got %#v", args)
	}

	// Range beyond the cap is clamped to maxRange.
	q, args, err = buildMetricsQuery(MetricFilter{
		From: to.Add(-60 * 24 * time.Hour),
		To:   to,
	})
	if err != nil {
		t.Fatal(err)
	}
	gotFrom, _ := args[0].(time.Time)
	wantFrom := to.Add(-rawMaxRange)
	if !gotFrom.Equal(wantFrom) {
		t.Fatalf("range clamp: got %v want %v\n%s", gotFrom, wantFrom, q)
	}
}

// A corporate scope must appear as a target_id subquery so a client cannot read
// another corporate's series by passing a known target id.
func TestBuildMetricsQueryCorporateScope(t *testing.T) {
	corp := "f8bbf7d4-1e38-4739-943d-908fccd29603"
	q, args, err := buildMetricsQuery(MetricFilter{
		TargetID:    "f8bbf7d4-1e38-4739-943d-908fccd29602",
		CorporateID: corp,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(q, "target_id IN (SELECT id FROM targets WHERE corporate_id =") {
		t.Fatalf("corporate scope missing:\n%s", q)
	}
	found := false
	for _, a := range args {
		if a == corp {
			found = true
		}
	}
	if !found {
		t.Fatalf("corporate id not bound as an arg: %#v", args)
	}
}

func TestBuildStatsQuery(t *testing.T) {
	q, args, err := buildStatsQuery(MetricFilter{
		TargetID: "f8bbf7d4-1e38-4739-943d-908fccd29602",
		Metric:   "ifInOctets,ifInErrors",
	})
	if err != nil {
		t.Fatal(err)
	}
	// The LAG rate derivation only applies to raw error counters; traffic bps is
	// already a rate and must pass through unchanged.
	if !strings.Contains(q, "lag(value) OVER w") {
		t.Fatalf("error-counter rate lag missing:\n%s", q)
	}
	if !strings.Contains(q, "'ifInErrors','ifOutErrors'") {
		t.Fatalf("rate gate missing:\n%s", q)
	}
	// The LAG branch must be gated in its own SELECT, not in a CASE over every
	// row: a window clause over the whole query costs ~9x the split shape
	// (1401ms vs 250ms over 7 days for one target).
	if got := strings.Count(q, "metric IN ('ifInErrors','ifOutErrors')"); got != 1 {
		t.Fatalf("error branch must be filtered by its own predicate, got %d:\n%s", got, q)
	}
	if !strings.Contains(q, "UNION ALL") {
		t.Fatalf("error metrics must be split into a separate branch:\n%s", q)
	}
	if strings.Contains(q, "CASE WHEN metric IN") {
		t.Fatalf("rate derivation must not sit in a CASE over all metrics:\n%s", q)
	}
	// The aggregate must run over the same bucketed points the chart draws, not
	// over raw rows. Raw rows put Max above the highest plotted point (2.02 vs
	// 1.93 Gbps over 5 days) and Min at 0 bps for a dip the line never showed.
	if !strings.Contains(q, "GROUP BY metric, series_id,\n				(trunc(extract(epoch FROM ts))::bigint") {
		t.Fatalf("stats must aggregate bucketed points:\n%s", q)
	}
	if !strings.Contains(q, "array_agg(v ORDER BY ts DESC)") {
		t.Fatalf("bucket representative must be the last sample:\n%s", q)
	}
	// Series identity must match the frontend: ifIndex first, then pon_id, then
	// name, so a stats row maps back to one plotted line.
	for _, frag := range []string{"labels->>'ifIndex'", "labels->>'pon_id'", "labels->>'name'"} {
		if !strings.Contains(q, frag) {
			t.Fatalf("series identity missing %q:\n%s", frag, q)
		}
	}
	// Stats must be grouped per series, never collapsed into one row.
	if !strings.Contains(q, "GROUP BY metric, series_id") {
		t.Fatalf("per-series grouping missing:\n%s", q)
	}
	// The bucket must be bound, and it must be the same bucket the point query
	// uses — a different bucket re-introduces the mismatch between card and line.
	bucket, ok := args[len(args)-1].(int64)
	if !ok || bucket <= 0 {
		t.Fatalf("bucket arg must be a positive trailing int64, got %#v", args[len(args)-1])
	}
	names, ok := args[1].([]string)
	if !ok || len(names) != 2 || names[1] != "ifInErrors" {
		t.Fatalf("metric csv split: got %#v", args[1])
	}
}

// Grouping the point query on the labels jsonb made Postgres sort and compare
// JSON for every row in the window (1712ms vs 871ms for one target over 7 days)
// and emitted duplicate points when a single interface carried two label
// variants ({"ifIndex":"19"} and {"name":"sfp-sfpplus1","ifIndex":"19"}).
func TestBuildMetricsQueryGroupsOnSeriesIdentity(t *testing.T) {
	q, _, err := buildMetricsQuery(MetricFilter{
		TargetID: "f8bbf7d4-1e38-4739-943d-908fccd29602",
		From:     time.Unix(1000, 0).UTC(),
		To:       time.Unix(1000, 0).UTC().Add(7 * 24 * time.Hour),
	})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(q, "GROUP BY target_id, metric, labels") {
		t.Fatalf("must not group on the labels jsonb:\n%s", q)
	}
	if !strings.Contains(q, "labels->>'ifIndex'") {
		t.Fatalf("group key must be the series identity:\n%s", q)
	}
	// The labels column has to come back as an aggregate to stay in the SELECT.
	if !strings.Contains(q, "array_agg(labels ORDER BY ts DESC)") {
		t.Fatalf("labels must be recovered by array_agg:\n%s", q)
	}
	if !strings.Contains(q, "PARTITION BY target_id, metric,") {
		t.Fatalf("per-series cap must partition on the identity, not labels:\n%s", q)
	}
	// Integer bucket arithmetic: extract(epoch) is numeric, so dividing it by a
	// bigint ran the whole window through numeric division. Same buckets, ~1.3x
	// cheaper (verified 0 mismatches over 2.34M rows).
	if !strings.Contains(q, "trunc(extract(epoch FROM ts))::bigint") {
		t.Fatalf("bucket key must use integer division:\n%s", q)
	}
	if strings.Contains(q, "floor(extract(epoch FROM ts)") {
		t.Fatalf("numeric floor division must be gone:\n%s", q)
	}
}

func TestEffectiveBucket(t *testing.T) {
	to := time.Unix(2000000000, 0).UTC()
	cases := []struct {
		name      string
		rangeSpan time.Duration
		requested int
		want      int64
	}{
		{"1h/1m", time.Hour, 60, 300},
		{"1h/auto", time.Hour, 0, 300},
		{"6h/1m", 6 * time.Hour, 60, 300},
		{"12h/1m", 12 * time.Hour, 60, 300},
		{"12h/5m", 12 * time.Hour, 300, 300},
		{"24h/1m", 24 * time.Hour, 60, 300},
		{"24h/auto", 24 * time.Hour, 0, 300},
		{"24h/5m", 24 * time.Hour, 300, 300},
		{"3d/5m", 3 * 24 * time.Hour, 300, 300},
		{"7d/1m", 7 * 24 * time.Hour, 60, 360},
		{"30d/5m", 30 * 24 * time.Hour, 300, 1296},
		{"30d/600", 30 * 24 * time.Hour, 600, 1296},
		{"30d/auto", 30 * 24 * time.Hour, 0, 1296},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			from := to.Add(-tc.rangeSpan)
			if got := effectiveBucket(from, to, tc.requested); got != tc.want {
				t.Fatalf("effectiveBucket(%v, %v, %d) = %d, want %d",
					from, to, tc.requested, got, tc.want)
			}
		})
	}
}

func TestEffectiveBucketClampKeepsWindow(t *testing.T) {
	to := time.Unix(2000000000, 0).UTC()
	f := MetricFilter{
		From:          to.Add(-60 * 24 * time.Hour),
		To:            to,
		BucketSeconds: 60,
	}
	from, winTo := f.window()
	if !winTo.Equal(to) {
		t.Fatalf("clamp must not move to: got %v want %v", winTo, to)
	}
	if !from.Equal(to.Add(-rawMaxRange)) {
		t.Fatalf("clamp must cap from at maxRange: got %v want %v", from, to.Add(-rawMaxRange))
	}
	if got := f.EffectiveBucketSeconds(); got != 1296 {
		t.Fatalf("30d effective bucket = %d, want 1296", got)
	}
}
