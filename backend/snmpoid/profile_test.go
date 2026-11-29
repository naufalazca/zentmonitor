package snmpoid

import "testing"

func TestGroupFor(t *testing.T) {
	cases := map[string]string{"sysUpTime": "system", "hrProcessorLoad": "cpu", "hrMemoryUsedPct": "memory", "ifInOctets": "interfaces", "mtxrHlProcessorTemperature": "health", "unknown": ""}
	for name, want := range cases {
		if got := GroupFor(name); got != want {
			t.Fatalf("GroupFor(%q) = %q want %q", name, got, want)
		}
	}
}

func TestHostResGroup(t *testing.T) {
	if got := HostResGroup("hrDiskTotalBytes"); got != "memory" {
		t.Fatalf("HostResGroup() = %q want memory", got)
	}
}

func TestDetectProfile(t *testing.T) {
	cases := []struct {
		oid    string
		vendor string
		ok     bool
	}{
		{"1.3.6.1.4.1.14988.1", "mikrotik", true},
		{"1.3.6.1.4.1.14988", "mikrotik", true},
		{"1.3.6.1.4.1.14988.", "mikrotik", true},
		{"1.3.6.1.4.1.99999", "", false},
		{"", "", false},
	}
	for _, c := range cases {
		vendor, ok := DetectProfile(c.oid)
		if ok != c.ok || vendor != c.vendor {
			t.Fatalf("DetectProfile(%q) = %q,%v want %q,%v", c.oid, vendor, ok, c.vendor, c.ok)
		}
	}
}
