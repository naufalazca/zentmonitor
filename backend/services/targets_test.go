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
