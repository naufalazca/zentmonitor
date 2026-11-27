package poller

import "testing"

func TestResolveOID(t *testing.T) {
	if got, ok := resolveOID(snmpOID{OID: "1.2.3"}); !ok || got != "1.2.3" {
		t.Fatalf("direct oid: got %q ok=%v", got, ok)
	}
	if got, ok := resolveOID(snmpOID{Name: "sysUpTime"}); !ok || got != "1.3.6.1.2.1.1.3.0" {
		t.Fatalf("preset oid: got %q ok=%v", got, ok)
	}
	if _, ok := resolveOID(snmpOID{Name: "nope"}); ok {
		t.Fatal("expected unknown preset to fail")
	}
}

func TestSnmpValue(t *testing.T) {
	if v, ok := snmpValue(uint32(42)); !ok || v != 42 {
		t.Fatalf("uint32: got %v ok=%v", v, ok)
	}
	if _, ok := snmpValue("text"); ok {
		t.Fatal("non-numeric should be skipped")
	}
}
