package services

import "testing"

func TestRemovedInterfaces(t *testing.T) {
	cases := []struct {
		old, next []string
		want      []string
	}{
		{[]string{"1", "2"}, []string{"1", "2"}, nil},
		{[]string{"1", "2"}, []string{"1"}, []string{"2"}},
		{[]string{"1", "2"}, nil, []string{"1", "2"}},
		{nil, []string{"1"}, nil},
		{[]string{"1", "2", "3"}, []string{"3"}, []string{"1", "2"}},
	}
	for _, c := range cases {
		got := removedInterfaces(c.old, c.next)
		if len(got) != len(c.want) {
			t.Fatalf("removedInterfaces(%v,%v) = %v want %v", c.old, c.next, got, c.want)
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Fatalf("removedInterfaces(%v,%v) = %v want %v", c.old, c.next, got, c.want)
			}
		}
	}
}

func TestAllConfirmed(t *testing.T) {
	if allConfirmed([]string{"1"}, nil) {
		t.Fatal("missing confirmation must not pass")
	}
	if allConfirmed([]string{"1", "2"}, []string{"1"}) {
		t.Fatal("partial confirmation must not pass")
	}
	if !allConfirmed([]string{"1", "2"}, []string{"2", "1"}) {
		t.Fatal("full confirmation should pass")
	}
}

// An omitted corporate_id (nil) must stay nil so Update can keep the existing
// owner; an explicit empty string is an unassign; a value is trimmed.
func TestNormalizeCorporate(t *testing.T) {
	if got := normalizeCorporate(nil); got != nil {
		t.Errorf("nil: got %v want nil (omitted = unchanged)", got)
	}
	if got := normalizeCorporate(strp("")); got != nil {
		t.Errorf("empty: got %v want nil (explicit unassign)", got)
	}
	if got := normalizeCorporate(strp("  corp-1  ")); got == nil || *got != "corp-1" {
		t.Errorf("trim: got %v want corp-1", got)
	}
}

func strp(s string) *string { return &s }
