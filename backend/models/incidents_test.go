package models

import (
	"strings"
	"testing"
	"time"
)

// incidentsOverlapQuery must use the half-open overlap and include ongoing
// incidents (ended_at IS NULL), with corporate scope only when asked.
func TestIncidentsOverlapQuery(t *testing.T) {
	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(24 * time.Hour)

	q, args := incidentsOverlapQuery("", from, to)
	lower := strings.ToLower(q)
	for _, want := range []string{
		"started_at < $2::timestamptz",
		"ended_at is null or ended_at > $1::timestamptz",
	} {
		if !strings.Contains(lower, want) {
			t.Fatalf("query missing %q:\n%s", want, q)
		}
	}
	if strings.Contains(lower, "corporate_id") {
		t.Fatalf("unscoped query must not reference corporate_id:\n%s", q)
	}
	if len(args) != 2 {
		t.Fatalf("unscoped args = %d, want 2", len(args))
	}

	q, args = incidentsOverlapQuery("f8bbf7d4-1e38-4739-943d-908fccd29603", from, to)
	if !strings.Contains(strings.ToLower(q), "corporate_id = $3::uuid") {
		t.Fatalf("scoped query missing corporate predicate:\n%s", q)
	}
	if len(args) != 3 {
		t.Fatalf("scoped args = %d, want 3", len(args))
	}
}
