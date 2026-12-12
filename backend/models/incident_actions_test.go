package models

import (
	"strings"
	"testing"
)

// incidentActionsQuery must join users for the actor name and read one
// incident chronologically with a stable tiebreak on id. The scoped variant
// appends its predicate BEFORE ORDER BY, never after.
func TestIncidentActionsQuery(t *testing.T) {
	q := incidentActionsQuery(false)
	lower := strings.ToLower(q)
	for _, want := range []string{
		"left join users",
		"a.incident_id = $1",
		"order by a.created_at, a.id",
	} {
		if !strings.Contains(lower, want) {
			t.Fatalf("query missing %q:\n%s", want, q)
		}
	}
	if strings.Contains(lower, "a.id = $2") {
		t.Fatalf("unscoped query must not filter by action id:\n%s", q)
	}

	q = incidentActionsQuery(true)
	lower = strings.ToLower(q)
	if !strings.Contains(lower, "a.id = $2") {
		t.Fatalf("scoped query missing action id predicate:\n%s", q)
	}
	if strings.Index(lower, "a.id = $2") > strings.Index(lower, "order by") {
		t.Fatalf("scoped predicate must precede ORDER BY:\n%s", q)
	}
}
