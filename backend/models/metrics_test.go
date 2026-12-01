package models

import (
	"strings"
	"testing"
	"time"
)

// The availability aggregate is the source of truth for uptime; it must run on
// plain PG and Timescale (date_trunc/avg both do), always filter to icmp.up, and
// group per UTC day. Corporate scope must fold in as the subquery a client
// cannot bypass.
func TestDailyAvailabilityQuery(t *testing.T) {
	q, scoped := dailyAvailabilityQuery("")
	if scoped {
		t.Fatal("no corporate id must not scope")
	}
	for _, want := range []string{
		"metric = 'icmp.up'",
		"date_trunc('day', ts at time zone 'utc')",
		"group by target_id, day",
		"ts >= $1::timestamptz and ts < $2::timestamptz",
	} {
		if !strings.Contains(strings.ToLower(q), strings.ToLower(want)) {
			t.Fatalf("query missing %q:\n%s", want, q)
		}
	}
	// Truncation must be pinned to UTC and the upper bound exclusive, or a
	// non-UTC session / a sample at next-midnight splits one day into two rows
	// for the same target (React duplicate key).
	if strings.Contains(q, "date_trunc('day', ts)") {
		t.Fatalf("day truncation must be UTC-pinned, not session-tz:\n%s", q)
	}
	if strings.Contains(q, "corporate_id") {
		t.Fatalf("unscoped query must not reference corporate_id:\n%s", q)
	}

	q, scoped = dailyAvailabilityQuery("f8bbf7d4-1e38-4739-943d-908fccd29603")
	if !scoped {
		t.Fatal("corporate id must scope")
	}
	if !strings.Contains(q, "target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)") {
		t.Fatalf("corporate scope subquery missing:\n%s", q)
	}
}

func TestDedupeInterfaceSeries(t *testing.T) {
	t0 := time.Unix(100, 0)
	t1 := time.Unix(200, 0)
	ms := []Metric{
		{Metric: "ifInOctets", Value: 1, Labels: map[string]any{"ifIndex": "7"}, TS: t0},
		{Metric: "ifInOctets", Value: 2, Labels: map[string]any{"ifIndex": "7", "name": "sfp1"}, TS: t1},
		{Metric: "ifInOctets", Value: 3, Labels: map[string]any{"ifIndex": "1"}, TS: t0},
		{Metric: "hrDiskUsedPct", Value: 10, Labels: map[string]any{"name": "system disk"}, TS: t0},
		{Metric: "hrMemoryUsedPct", Value: 20, Labels: map[string]any{"name": "main memory"}, TS: t0},
	}
	out := dedupeInterfaceSeries(ms)
	if len(out) != 4 {
		t.Fatalf("got %d series, want 4 (if7 collapsed, other labels distinct)", len(out))
	}
	for _, m := range out {
		if m.Metric == "ifInOctets" && m.Labels["ifIndex"] == "7" {
			if m.Value != 2 || m.Labels["name"] != "sfp1" {
				t.Fatalf("if7 should keep the freshest named row, got value=%v labels=%v", m.Value, m.Labels)
			}
		}
	}
}
