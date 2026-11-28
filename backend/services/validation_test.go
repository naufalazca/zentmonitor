package services

import (
	"encoding/json"
	"testing"

	"zentmonitor/models"
)

func TestValidateKindConfigSNMPChainsICMP(t *testing.T) {
	valid := models.Target{Kind: models.KindSNMP, Config: json.RawMessage(`{"host":"1.1.1.1","community":"public","count":4}`)}
	if err := validateKindConfig(&valid); err != nil {
		t.Fatalf("valid snmp config rejected: %v", err)
	}
	bad := models.Target{Kind: models.KindSNMP, Config: json.RawMessage(`{"host":"1.1.1.1","community":"public","count":21}`)}
	err := validateKindConfig(&bad)
	if err == nil {
		t.Fatal("expected out-of-range count to fail")
	}
	if _, ok := err.(*ValidationError); !ok {
		t.Fatalf("want *ValidationError, got %T", err)
	}
}

func TestValidateICMPConfig(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		wantErr bool
	}{
		{"valid", `{"host":"1.1.1.1","count":4,"size":56}`, false},
		{"host only", `{"host":"1.1.1.1"}`, false},
		{"missing host", `{"count":4}`, true},
		{"blank host", `{"host":"  "}`, true},
		{"count too high", `{"host":"x","count":21}`, true},
		{"count too low", `{"host":"x","count":-1}`, true},
		{"size too low", `{"host":"x","size":7}`, true},
		{"size too high", `{"host":"x","size":70000}`, true},
		{"bad json", `{`, true},
	}
	for _, c := range cases {
		err := validateICMPConfig(json.RawMessage(c.raw))
		if (err != nil) != c.wantErr {
			t.Fatalf("%s: err=%v wantErr=%v", c.name, err, c.wantErr)
		}
		if c.wantErr {
			if _, ok := err.(*ValidationError); !ok {
				t.Fatalf("%s: want *ValidationError, got %T", c.name, err)
			}
		}
	}
}
