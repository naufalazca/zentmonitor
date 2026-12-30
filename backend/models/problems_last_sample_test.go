package models

import (
	"strings"
	"testing"
)

// The confirmation read must stay cheap and honest: newest icmp.up sample for
// one target, bounded by the window so a stale down sample from an earlier
// outage can never confirm a fresh single miss.
func TestLastUpSampleQuery(t *testing.T) {
	q := lastUpSampleQuery()
	for _, want := range []string{
		"metric = 'icmp.up'",
		"target_id = $1::uuid",
		"interval '1 second'",
		"order by ts desc",
		"limit 1",
	} {
		if !strings.Contains(strings.ToLower(q), want) {
			t.Fatalf("query missing %q:\n%s", want, q)
		}
	}
}
