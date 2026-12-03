package poller

import (
	"context"
	"testing"
	"time"

	"zentmonitor/models"
)

func TestAllLost(t *testing.T) {
	up := []models.Metric{{Metric: "icmp.up", Value: 1}, {Metric: "icmp.loss_pct", Value: 0}}
	down := []models.Metric{{Metric: "icmp.up", Value: 0}, {Metric: "icmp.loss_pct", Value: 100}}
	noUp := []models.Metric{{Metric: "icmp.loss_pct", Value: 0}}

	cases := []struct {
		name string
		ms   []models.Metric
		want bool
	}{
		{"up", up, false},
		{"down", down, true},
		{"no icmp.up metric", noUp, false},
		{"nil", nil, false},
	}
	for _, c := range cases {
		if got := allLost(c.ms); got != c.want {
			t.Fatalf("%s: allLost() = %v want %v", c.name, got, c.want)
		}
	}
}

func TestTimeLeft(t *testing.T) {
	// No deadline -> always allowed.
	if !timeLeft(context.Background(), 4) {
		t.Fatal("no deadline must allow a retry")
	}
	short, sc := context.WithTimeout(context.Background(), 2*time.Second)
	defer sc()
	if timeLeft(short, 4) {
		t.Fatal("2s left cannot fit a 4-packet round")
	}
	long, lc := context.WithTimeout(context.Background(), 30*time.Second)
	defer lc()
	if !timeLeft(long, 4) {
		t.Fatal("30s left must allow a 4-packet round")
	}
}
