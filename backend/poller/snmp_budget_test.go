package poller

import (
	"testing"
	"time"
)

// One lost UDP reply must not eat the poll cycle: 25s cycle, 6s worst case.
func TestSnmpRetryBudget(t *testing.T) {
	cases := []struct {
		timeout int
		want    time.Duration
	}{
		{0, 3 * time.Second},
		{25, 3 * time.Second},
		{2, 2 * time.Second},
	}
	for _, c := range cases {
		got, retries := snmpRetryBudget(c.timeout)
		if got != c.want || retries != 1 {
			t.Fatalf("snmpRetryBudget(%d) = %v/%d, want %v/1", c.timeout, got, retries, c.want)
		}
	}
}
