package services

import (
	"regexp"
	"strings"
)

// metricDisplay maps stored metric names to clean, user-facing labels so the
// frontend never has to render raw OID-derived names.
var metricDisplay = map[string]string{
	// system
	"sysUpTime":   "Uptime",
	"sysName":     "System Name",
	"sysDescr":    "System Description",
	"sysObjectID": "System Object ID",

	// interfaces: inbound (ifIn*) is download, outbound (ifOut*) is upload
	"ifInOctets":   "Download",
	"ifOutOctets":  "Upload",
	"ifInErrors":   "Download Errors",
	"ifOutErrors":  "Upload Errors",
	"ifOperStatus": "Status",
	"ifSpeed":      "Speed",
	"ifHighSpeed":  "Speed (high)",

	// host resources
	"hrProcessorLoad":     "CPU Load",
	"hrMemoryUsedPct":     "Memory Used (%)",
	"hrMemoryUsedBytes":   "Memory Used",
	"hrMemoryTotalBytes":  "Memory Total",
	"hrDiskUsedPct":       "Disk Used (%)",
	"hrDiskUsedBytes":     "Disk Used",
	"hrDiskTotalBytes":    "Disk Total",
	"hrStorageUsedPct":    "Storage Used (%)",
	"hrStorageUsedBytes":  "Storage Used",
	"hrStorageTotalBytes": "Storage Total",

	// MikroTik health
	"mtxrHlProcessorTemperature":   "CPU Temperature",
	"mtxrHlProcessorFrequency":     "CPU Frequency",
	"mtxrHlPowerSupplyState":       "PSU State",
	"mtxrHlBackupPowerSupplyState": "Backup PSU State",
	"mtxrHlFanSpeed1":              "Fan 1",
	"mtxrHlFanSpeed2":              "Fan 2",
	"mtxrOpticalRxPower":           "RX Power",
	"mtxrOpticalTxPower":           "TX Power",
	"mtxrOpticalTemperature":       "Temperature",

	// icmp
	"icmp.rtt_avg_ms":    "Latency (avg)",
	"icmp.rtt_min_ms":    "Latency (min)",
	"icmp.rtt_max_ms":    "Latency (max)",
	"icmp.rtt_stddev_ms": "Latency (stddev)",
	"icmp.rtt_ms":        "Latency (avg)",
	"icmp.jitter_ms":     "Jitter",
	"icmp.loss_pct":      "Packet Loss (%)",
	"icmp.up":            "Reachable",

	// OLT C-DATA
	"olt_cdata_total_onu":        "Total ONU",
	"olt_cdata_registered_onu":   "Registered ONU",
	"olt_cdata_online_onu":       "Online ONU",
	"olt_cdata_active_onu":       "Active ONU",
	"olt_cdata_onu_alarm":        "ONU Alarms",
	"olt_cdata_alarms_active":    "Active Alarms",
	"olt_cdata_cpu_pct":          "CPU (%)",
	"olt_cdata_ram_pct":          "RAM (%)",
	"olt_cdata_temp_c":           "Temperature (C)",
	"olt_cdata_uptime_s":         "Uptime",
	"olt_cdata_pon_online":       "PON Online ONU",
	"olt_cdata_pon_total":        "PON Total ONU",
	"olt_cdata_onu_rx_power_dbm": "ONU RX Power",
}

var (
	metricCamelRe = regexp.MustCompile(`([a-z0-9])([A-Z])`)
	metricSepRe   = regexp.MustCompile(`[._\-]+`)
	metricDigitRe = regexp.MustCompile(`([A-Za-z])([0-9])`)
)

// DisplayName returns the clean label for a metric. Unknown names are prettified
// and stripped of vendor prefixes like "mtxr".
func DisplayName(metric string) string {
	if v, ok := metricDisplay[metric]; ok {
		return v
	}
	return prettifyMetric(metric)
}

func prettifyMetric(s string) string {
	s = metricCamelRe.ReplaceAllString(s, "$1 $2")
	s = metricSepRe.ReplaceAllString(s, " ")
	s = metricDigitRe.ReplaceAllString(s, "$1 $2")
	parts := strings.Fields(s)
	out := parts[:0]
	for _, p := range parts {
		switch strings.ToLower(p) {
		case "mtxr", "hl":
			continue
		}
		out = append(out, titleWord(p))
	}
	if len(out) == 0 {
		return s
	}
	return strings.Join(out, " ")
}

// titleWord upper-cases the first character and leaves the rest as-is, so
// acronyms/units keep their original casing.
func titleWord(p string) string {
	if p == "" {
		return p
	}
	return strings.ToUpper(p[:1]) + p[1:]
}

// DisplayValue renders numeric status metrics as readable text. PSU/power
// supply state uses 0=Fail, 1=OK. Empty means "show the raw number".
func DisplayValue(metric string, value float64) string {
	lm := strings.ToLower(metric)
	if metric == "icmp.up" {
		switch value {
		case 0:
			return "Down"
		case 1:
			return "Up"
		}
	}
	// mtxrGaugeTable status rows ("fan-state", "psu1-state") report 0 = OK, the
	// opposite of the mtxrHl*State scalars. Checked first because "psu1-state"
	// also matches the psu+state rule below.
	if strings.HasSuffix(lm, "-state") {
		switch value {
		case 0:
			return "OK"
		case 1:
			return "Fail"
		}
	}
	if strings.Contains(lm, "state") && (strings.Contains(lm, "psu") || strings.Contains(lm, "powersupply")) {
		switch value {
		case 0:
			return "Fail"
		case 1:
			return "OK"
		}
	}
	return ""
}
