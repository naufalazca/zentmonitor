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
		From: to.Add(-30 * 24 * time.Hour),
		To:   to,
	})
	if err != nil {
		t.Fatal(err)
	}
	gotFrom, _ := args[0].(time.Time)
	wantFrom := to.Add(-maxRange)
	if !gotFrom.Equal(wantFrom) {
		t.Fatalf("range clamp: got %v want %v\n%s", gotFrom, wantFrom, q)
	}
}
