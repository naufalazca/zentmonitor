package controllers

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// loginBanDurations is the escalation ladder. Every loginFailuresPerStage
// failures cost one ban: 3 failures -> 5 min, the next 3 -> 15 min, the next 3
// -> 60 min. A fourth round is a permanent block. A successful login resets the
// IP to a clean slate (failures and ban count), so a user who mistyped once and
// then got in is not punished later.
var loginBanDurations = [...]time.Duration{5 * time.Minute, 15 * time.Minute, 60 * time.Minute}

const (
	// loginFailuresPerStage is the number of failed attempts before a ban.
	loginFailuresPerStage = 3
	// loginBucketIdleTTL drops a record that has been quiet this long. Bans
	// themselves are kept until they expire (or forever when permanent).
	loginBucketIdleTTL = 6 * time.Hour
)

type loginBucket struct {
	failures int
	// bans is how many bans this IP has already served. Reaching
	// len(loginBanDurations) means the ladder is exhausted: permanent block.
	bans int
	// until is when the current ban expires (zero when not banned).
	until time.Time
	seen  time.Time
}

func (b *loginBucket) permanent() bool { return b.bans >= len(loginBanDurations) }

// loginThrottle is the in-memory failed-login store, keyed by client IP. State
// lives in the process on purpose: a restart clears every ban, which is the
// manual unblock path and keeps the DB out of the hot login path.
type loginThrottle struct {
	mu        sync.Mutex
	buckets   map[string]*loginBucket
	lastSweep time.Time
}

func newLoginThrottle() *loginThrottle {
	return &loginThrottle{buckets: make(map[string]*loginBucket)}
}

// blocked reports how long the caller must still wait, and whether the block is
// permanent.
func (t *loginThrottle) blocked(ip string, now time.Time) (time.Duration, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	b, ok := t.buckets[ip]
	if !ok {
		return 0, false
	}
	if b.permanent() {
		return 0, true
	}
	if now.Before(b.until) {
		return b.until.Sub(now), false
	}
	return 0, false
}

// fail records one wrong credential and applies the next ban when the current
// stage fills up. It returns the ban duration that was just applied (zero when
// the attempt merely counted).
func (t *loginThrottle) fail(ip string, now time.Time) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.sweepIfDue(now)

	b, ok := t.buckets[ip]
	if !ok {
		b = &loginBucket{}
		t.buckets[ip] = b
	}
	b.seen = now
	b.failures++
	if b.failures < loginFailuresPerStage {
		return 0
	}
	b.failures = 0
	if b.permanent() { // already past the ladder, nothing left to escalate
		return 0
	}
	d := loginBanDurations[b.bans]
	b.bans++
	b.until = now.Add(d)
	return d
}

// reset clears the record after a successful login.
func (t *loginThrottle) reset(ip string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.buckets, ip)
}

// sweepIfDue drops idle records so a wide scan of spoofed sources cannot grow
// the map without bound. Bans (active or permanent) are never dropped.
func (t *loginThrottle) sweepIfDue(now time.Time) {
	if now.Sub(t.lastSweep) < time.Hour {
		return
	}
	t.lastSweep = now
	for ip, b := range t.buckets {
		if b.permanent() || now.Before(b.until) {
			continue
		}
		if now.Sub(b.seen) > loginBucketIdleTTL {
			delete(t.buckets, ip)
		}
	}
}

// cloudflareNets are the edge ranges that may speak for a client. Extend from
// https://www.cloudflare.com/ips-v4 and /ips-v6 when Cloudflare announces more.
var cloudflareNets = mustParseCIDRs([]string{
	"173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
	"141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
	"197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
	"104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
	"2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
	"2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
})

func mustParseCIDRs(raw []string) []*net.IPNet {
	nets := make([]*net.IPNet, 0, len(raw))
	for _, s := range raw {
		_, n, err := net.ParseCIDR(s)
		if err != nil {
			continue
		}
		nets = append(nets, n)
	}
	return nets
}

// clientIP is the rate-limit identity. Which header is believed depends on the
// peer, and each branch is unforgeable by the client:
//   - peer is a Cloudflare edge  -> CF-Connecting-IP (CF overwrites it), XFF next
//   - peer is private/loopback (nginx on the host, or the docker bridge
//     gateway it proxies through) -> X-Real-IP, which nginx always overwrites
//     with $remote_addr. CF-Connecting-IP is NOT trusted here: nginx forwards
//     client headers verbatim, so a direct-to-origin hit could set it.
//     X-Forwarded-For is not trusted either — it is a client-appended list.
//   - anything else              -> the socket address, headers ignored
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	host = strings.TrimSpace(host)
	ip := net.ParseIP(host)
	if ip == nil {
		return host
	}
	if cloudflareEdge(ip) {
		for _, h := range []string{"CF-Connecting-IP", "X-Forwarded-For", "X-Real-IP"} {
			if v := headerIP(r, h); v != "" {
				return v
			}
		}
		return host
	}
	if internalPeer(ip) {
		return headerOr(headerIP(r, "X-Real-IP"), host)
	}
	return host
}

// internalPeer reports whether the connection came from the local host, the
// docker bridge that nginx proxies over (172.16/12), or the management LAN.
// Only these can speak for a client, and only via X-Real-IP.
func internalPeer(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast()
}

func headerIP(r *http.Request, name string) string {
	v := r.Header.Get(name)
	if name == "X-Forwarded-For" {
		v, _, _ = strings.Cut(v, ",")
	}
	v = strings.TrimSpace(v)
	if parsed := net.ParseIP(v); parsed != nil {
		return parsed.String()
	}
	return ""
}

func headerOr(v, fallback string) string {
	if v == "" {
		return fallback
	}
	return v
}

func cloudflareEdge(ip net.IP) bool {
	for _, n := range cloudflareNets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// realIP replaces chi's middleware.RealIP, which trusts headers from every
// peer. Order matters: it must run before the logger.
func realIP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.RemoteAddr = clientIP(r)
		next.ServeHTTP(w, r)
	})
}
