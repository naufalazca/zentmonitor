package services

import "testing"

func TestDisplayName(t *testing.T) {
	cases := map[string]string{
		"mtxrHlProcessorFrequency": "CPU Frequency",
		"mtxrOpticalRxPower":       "RX Power",
		"hrProcessorLoad":          "CPU Load",
		"ifInOctets":               "Download",
		"ifOutOctets":              "Upload",
		"board-temperature1":       "Board Temperature 1",
		"mtxrSomethingRate":        "Something Rate",
		"icmp.rtt_avg_ms":          "Latency (avg)",
		"icmp.loss_pct":            "Packet Loss (%)",
		"icmp.up":                  "Reachable",
	}
	for in, want := range cases {
		if got := DisplayName(in); got != want {
			t.Fatalf("DisplayName(%q) = %q want %q", in, got, want)
		}
	}
}

func TestDisplayValue(t *testing.T) {
	cases := []struct {
		metric string
		value  float64
		want   string
	}{
		{"mtxrHlPowerSupplyState", 0, "Fail"},
		{"mtxrHlPowerSupplyState", 1, "OK"},
		{"mtxrHlBackupPowerSupplyState", 0, "Fail"},
		// Gauge status rows: 0 = OK, the inverse of the scalar OIDs above.
		{"psu1-state", 1, "Fail"},
		{"psu2-state", 0, "OK"},
		{"fan-state", 0, "OK"},
		{"fan-state", 1, "Fail"},
		{"hrProcessorLoad", 0, ""},
		{"sysUpTime", 1, ""},
		{"icmp.up", 1, "Up"},
		{"icmp.up", 0, "Down"},
	}
	for _, c := range cases {
		if got := DisplayValue(c.metric, c.value); got != c.want {
			t.Fatalf("DisplayValue(%q,%v) = %q want %q", c.metric, c.value, got, c.want)
		}
	}
}
