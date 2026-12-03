package controllers

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func httptestRequest(remote string, hdr map[string]string) *http.Request {
	r := httptest.NewRequest("POST", "/api/login", nil)
	r.RemoteAddr = remote
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	return r
}

func TestLoginThrottleLadder(t *testing.T) {
	th := newLoginThrottle()
	now := time.Now()
	ip := "203.0.113.7"

	// 2 failures: still just a plain 401.
	for i := 0; i < 2; i++ {
		if d := th.fail(ip, now); d != 0 {
			t.Fatalf("failure %d banned for %v, want no ban", i+1, d)
		}
	}
	// The 3rd failure starts the 5 minute ban.
	if d := th.fail(ip, now); d != 5*time.Minute {
		t.Fatalf("3rd failure ban = %v, want 5m", d)
	}
	if left, perm := th.blocked(ip, now.Add(time.Minute)); perm || left != 4*time.Minute {
		t.Fatalf("during ban: left=%v perm=%v, want 4m false", left, perm)
	}
	if left, _ := th.blocked(ip, now.Add(6*time.Minute)); left != 0 {
		t.Fatalf("after ban expiry: left=%v, want 0", left)
	}

	// Second stage: 3 more failures -> 15 minutes.
	later := now.Add(6 * time.Minute)
	th.fail(ip, later)
	th.fail(ip, later)
	if d := th.fail(ip, later); d != 15*time.Minute {
		t.Fatalf("6th failure ban = %v, want 15m", d)
	}

	// Third stage: 3 more failures -> 60 minutes.
	later = later.Add(16 * time.Minute)
	th.fail(ip, later)
	th.fail(ip, later)
	if d := th.fail(ip, later); d != 60*time.Minute {
		t.Fatalf("9th failure ban = %v, want 60m", d)
	}

	// Fourth round -> permanent.
	later = later.Add(61 * time.Minute)
	th.fail(ip, later)
	th.fail(ip, later)
	th.fail(ip, later)
	if _, perm := th.blocked(ip, later.Add(24*time.Hour)); !perm {
		t.Fatal("12th failure did not produce a permanent block")
	}
	if _, perm := th.blocked(ip, later.Add(365*24*time.Hour)); !perm {
		t.Fatal("permanent block expired")
	}
}

func TestLoginThrottleResetsOnSuccess(t *testing.T) {
	th := newLoginThrottle()
	now := time.Now()
	ip := "198.51.100.9"

	th.fail(ip, now)
	th.fail(ip, now)
	th.reset(ip)
	for i := 0; i < 2; i++ {
		if d := th.fail(ip, now); d != 0 {
			t.Fatalf("after reset, failure %d banned (%v)", i+1, d)
		}
	}
	if _, perm := th.blocked(ip, now); perm {
		t.Fatal("permanent block after a reset")
	}
}

func TestLoginThrottleIsPerIP(t *testing.T) {
	th := newLoginThrottle()
	now := time.Now()
	th.fail("198.51.100.1", now)
	th.fail("198.51.100.1", now)
	th.fail("198.51.100.1", now)
	if _, perm := th.blocked("198.51.100.1", now); perm {
		t.Fatal("single stage ban reported as permanent")
	}
	if left, _ := th.blocked("198.51.100.2", now); left != 0 {
		t.Fatalf("a different IP inherited the ban: %v", left)
	}
}

func TestClientIPTrustsOnlyKnownProxies(t *testing.T) {
	cases := []struct {
		name   string
		remote string
		hdr    map[string]string
		want   string
	}{
		{"direct, spoofed XFF ignored", "203.0.113.5:5555", map[string]string{"X-Forwarded-For": "1.1.1.1", "X-Real-IP": "1.1.1.1", "CF-Connecting-IP": "1.1.1.1"}, "203.0.113.5"},
		{"loopback nginx", "127.0.0.1:5555", map[string]string{"X-Real-IP": "203.0.113.7"}, "203.0.113.7"},
		{"loopback, spoofed CF header ignored", "127.0.0.1:5555", map[string]string{"CF-Connecting-IP": "1.1.1.1", "X-Real-IP": "203.0.113.7"}, "203.0.113.7"},
		{"docker bridge peer uses X-Real-IP", "172.20.0.1:5555", map[string]string{"X-Real-IP": "203.0.113.8"}, "203.0.113.8"},
		{"docker bridge, only XFF set", "172.20.0.1:5555", map[string]string{"X-Forwarded-For": "1.1.1.1"}, "172.20.0.1"},
		{"cloudflare edge", "172.70.1.1:443", map[string]string{"CF-Connecting-IP": "198.51.100.4"}, "198.51.100.4"},
		{"cloudflare, XFF fallback", "162.158.0.1:443", map[string]string{"X-Forwarded-For": "198.51.100.4, 10.0.0.1"}, "198.51.100.4"},
		{"loopback, garbage header", "127.0.0.1:5555", map[string]string{"X-Real-IP": "not-an-ip"}, "127.0.0.1"},
		{"cloudflare range boundary", "131.0.72.5:443", map[string]string{"CF-Connecting-IP": "198.51.100.9"}, "198.51.100.9"},
	}
	for _, c := range cases {
		r := httptestRequest(c.remote, c.hdr)
		if got := clientIP(r); got != c.want {
			t.Errorf("%s: clientIP=%q want %q", c.name, got, c.want)
		}
	}
}
