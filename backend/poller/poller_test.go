package poller

import (
	"encoding/json"
	"testing"

	"zentmonitor/models"
)

func TestPrunePrevious(t *testing.T) {
	previous := map[string]metricSample{
		"t1:ifInOctets:1":  {},
		"t1:ifOutOctets:1": {},
		"t1:ifInOctets:9":  {},
		"t2:ifInOctets:1":  {},
		"bad-key":          {},
	}
	active := map[string]models.Target{
		"t1": {ID: "t1", Kind: models.KindSNMP, Config: json.RawMessage(`{"interfaces":["1"]}`)},
		// t2 removed entirely
	}
	prunePrevious(previous, active)
	if _, ok := previous["t1:ifInOctets:1"]; !ok {
		t.Fatal("allowed interface baseline should survive")
	}
	if _, ok := previous["t1:ifOutOctets:1"]; !ok {
		t.Fatal("allowed interface baseline should survive for every counter")
	}
	if _, ok := previous["t1:ifInOctets:9"]; ok {
		t.Fatal("interface outside the allowlist should be pruned")
	}
	if _, ok := previous["t2:ifInOctets:1"]; ok {
		t.Fatal("baselines of removed targets should be pruned")
	}
	if _, ok := previous["bad-key"]; ok {
		t.Fatal("malformed keys should be pruned")
	}
}

func TestTargetInterfaceAllowlist(t *testing.T) {
	snmp := models.Target{Kind: models.KindSNMP, Config: json.RawMessage(`{"interfaces":["3"]}`)}
	if sel := targetInterfaceAllowlist(snmp); !sel["3"] || sel["4"] {
		t.Fatalf("allowlist mismatch: %v", sel)
	}
	empty := models.Target{Kind: models.KindSNMP, Config: json.RawMessage(`{"interfaces":[]}`)}
	if sel := targetInterfaceAllowlist(empty); len(sel) != 0 {
		t.Fatalf("empty allowlist should select nothing, got %v", sel)
	}
	icmp := models.Target{Kind: models.KindICMP, Config: json.RawMessage(`{"host":"1.1.1.1"}`)}
	if sel := targetInterfaceAllowlist(icmp); sel != nil {
		t.Fatalf("non-snmp targets have no interface allowlist, got %v", sel)
	}
}
