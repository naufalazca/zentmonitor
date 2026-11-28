package poller

import (
	"context"
	"testing"
	"time"
)

func TestJitter(t *testing.T) {
	ms := func(v ...time.Duration) []time.Duration { return v }
	cases := []struct {
		name string
		rtts []time.Duration
		want float64
	}{
		{"empty", nil, 0},
		{"single", ms(1 * time.Millisecond), 0},
		{"pair", ms(10*time.Millisecond, 20*time.Millisecond), 10},
		{"three", ms(10*time.Millisecond, 20*time.Millisecond, 25*time.Millisecond), 7.5},
		{"negative", ms(30*time.Millisecond, 10*time.Millisecond), 20},
	}
	for _, c := range cases {
		if got := jitter(c.rtts); got != c.want {
			t.Fatalf("%s: jitter() = %v want %v", c.name, got, c.want)
		}
	}
}

func TestPingTimeout(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if got := pingTimeout(ctx, 20); got <= 0 || got >= 10*time.Second {
		t.Fatalf("pingTimeout with deadline = %v, want inside (0,10s)", got)
	}
	if got := pingTimeout(context.Background(), 4); got != 5*time.Second {
		t.Fatalf("pingTimeout no deadline = %v want 5s", got)
	}
}
