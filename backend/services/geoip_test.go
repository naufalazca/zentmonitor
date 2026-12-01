package services

import (
	"encoding/json"
	"testing"

	"zentmonitor/models"
)

// A GeoIP with no database must answer every lookup with nil instead of
// panicking, so target CRUD works whether or not the MMDB is present.
func TestGeoIPNotReady(t *testing.T) {
	g := NewGeoIP("", "")
	if g.Ready() {
		t.Fatal("empty path must not be ready")
	}
	if got := g.Lookup("1.1.1.1"); got != nil {
		t.Fatalf("not-ready lookup = %+v, want nil", got)
	}
	if err := g.Close(); err != nil {
		t.Fatalf("close on empty db: %v", err)
	}
}

// Hostnames can never be geolocated, so Lookup must skip them rather than
// trying to resolve DNS.
func TestGeoIPHostnameSkipped(t *testing.T) {
	g := NewGeoIP("", "")
	for _, host := range []string{"example.com", "router.local", "not-an-ip"} {
		if got := g.Lookup(host); got != nil {
			t.Fatalf("hostname %q = %+v, want nil", host, got)
		}
	}
}

func TestConfigHost(t *testing.T) {
	cases := []struct {
		raw  string
		want string
	}{
		{`{"host":"10.0.0.1"}`, "10.0.0.1"},
		{`{"host":"  10.0.0.1  "}`, "10.0.0.1"},
		{`{"path":"scripts/x.py"}`, ""},
		{`{}`, ""},
		{``, ""},
	}
	for _, c := range cases {
		if got := configHost(json.RawMessage(c.raw)); got != c.want {
			t.Fatalf("configHost(%q) = %q, want %q", c.raw, got, c.want)
		}
	}
}

// enrichGeo must be a safe no-op when the service is absent or not ready, so a
// target is only ever enriched (never blocked) by geo.
func TestEnrichGeoNilSafe(t *testing.T) {
	var tgt models.Target
	tgt.Config = json.RawMessage(`{"host":"1.1.1.1"}`)

	(&TargetService{}).enrichGeo(&tgt)
	if tgt.IPASN != nil || tgt.CountryCode != nil {
		t.Fatal("nil geo service must leave fields empty")
	}

	(&TargetService{geo: NewGeoIP("", "")}).enrichGeo(&tgt)
	if tgt.IPASN != nil || tgt.CountryCode != nil {
		t.Fatal("not-ready geo service must leave fields empty")
	}
}
