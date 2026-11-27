package services

import (
	"errors"
	"strings"
	"testing"
)

func TestFriendlyDiscoveryError(t *testing.T) {
	cases := []struct {
		err      error
		wantMsg  string
		wantHint string
	}{
		{errors.New("Request timed out (After 10 seconds)"), "snmp timeout", "UDP/161"},
		{errors.New("No response from 192.168.1.1"), "snmp timeout", "ping"},
		{errors.New("dial tcp: no such host"), "host tidak terjangkau", "ping"},
		{errors.New("snmp config: v3 not supported yet"), "SNMP v3 belum didukung", "v2c"},
	}
	for _, c := range cases {
		got := friendlyDiscoveryError(c.err)
		if got.Message != c.wantMsg {
			t.Fatalf("err %q: message %q want %q", c.err, got.Message, c.wantMsg)
		}
		if !strings.Contains(got.Hint, c.wantHint) {
			t.Fatalf("err %q: hint %q missing %q", c.err, got.Hint, c.wantHint)
		}
	}
}

func TestValidateSNMPConfig(t *testing.T) {
	valid := []string{
		`{"host":"10.0.0.1","version":"2c","community":"public"}`,
		`{"host":"10.0.0.1","version":"1","community":"public","groups":["system","cpu"],"interfaces":["1","2"]}`,
	}
	for _, c := range valid {
		if err := validateSNMPConfig([]byte(c)); err != nil {
			t.Fatalf("valid config rejected: %v (%s)", err, c)
		}
	}

	invalid := []string{
		`{"version":"2c","community":"public"}`,
		`{"host":"h","version":"3","community":"public"}`,
		`{"host":"h","version":"2c"}`,
		`{"host":"h","version":"2c","community":"public","groups":["bogus"]}`,
		`{"host":"h","version":"2c","community":"public","interfaces":[""]}`,
	}
	for _, c := range invalid {
		if err := validateSNMPConfig([]byte(c)); err == nil {
			t.Fatalf("invalid config accepted: %s", c)
		}
	}
}
