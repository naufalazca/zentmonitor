package poller

import "testing"

func TestGroupSelector(t *testing.T) {
	all := groupSelector(nil)
	if !all("cpu") || !all("memory") || !all("") {
		t.Fatal("empty selection should keep every group")
	}

	sel := groupSelector([]string{"system", "cpu"})
	if !sel("system") || !sel("cpu") {
		t.Fatal("selected groups should pass")
	}
	if sel("memory") || sel("health") {
		t.Fatal("unselected groups should be dropped")
	}
	if !sel("") {
		t.Fatal("ungrouped metrics should always pass")
	}
}

func TestInterfaceSelector(t *testing.T) {
	if sel := interfaceSelector(nil); sel == nil || len(sel) != 0 {
		t.Fatal("empty interface selection should be a non-nil empty set")
	}
	if sel := interfaceSelector([]string{}); sel == nil || len(sel) != 0 {
		t.Fatal("empty interface selection should be a non-nil empty set")
	}
	sel := interfaceSelector([]string{"1", "2"})
	if sel == nil || !sel["1"] || !sel["2"] {
		t.Fatal("selected indexes should be present")
	}

	ifaceSpec := metricSpec{group: "interfaces"}
	if keepInterface(ifaceSpec, "9", interfaceSelector(nil)) {
		t.Fatal("empty selection should drop every interface metric")
	}
	if keepInterface(ifaceSpec, "9", sel) {
		t.Fatal("unselected ifIndex should be dropped")
	}
	if !keepInterface(ifaceSpec, "2", sel) {
		t.Fatal("selected ifIndex should be kept")
	}

	scalarSpec := metricSpec{group: "system"}
	if !keepInterface(scalarSpec, "9", sel) {
		t.Fatal("non-interface metrics are never filtered by interface")
	}
	if !keepInterface(scalarSpec, "9", interfaceSelector(nil)) {
		t.Fatal("non-interface metrics pass even with no interfaces selected")
	}
}

func TestHostResGroup(t *testing.T) {
	cases := map[string]string{
		"hrProcessorLoad":  "cpu",
		"hrMemoryUsedPct":  "memory",
		"hrDiskTotalBytes": "memory",
		"hrStorageUsedPct": "memory",
		"sysUpTime":        "",
	}
	for name, want := range cases {
		if got := hostResGroup(name); got != want {
			t.Fatalf("hostResGroup(%q) = %q want %q", name, got, want)
		}
	}
}
