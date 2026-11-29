package models

import (
	"errors"
	"testing"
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
