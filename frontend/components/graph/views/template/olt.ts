import type { MetricView } from "../types.ts"

// C-DATA OLT metrics emitted by backend/scripts/olt_cdata/cdata.py. These are
// vendor-specific names; the OLT template owns every one of them so the sensor
// board and chart layer stay name-agnostic.
export const oltViews: Record<string, MetricView> = {
  olt_cdata_total_onu: {
    name: "olt_cdata_total_onu",
    kind: "scalar",
    section: "olt",
    format: "int",
  },
  olt_cdata_registered_onu: {
    name: "olt_cdata_registered_onu",
    kind: "scalar",
    section: "olt",
    format: "int",
  },
  olt_cdata_online_onu: {
    name: "olt_cdata_online_onu",
    kind: "scalar",
    section: "olt",
    format: "int",
  },
  olt_cdata_active_onu: {
    name: "olt_cdata_active_onu",
    kind: "scalar",
    section: "olt",
    format: "int",
  },
  olt_cdata_onu_alarm: {
    name: "olt_cdata_onu_alarm",
    kind: "scalar",
    section: "olt",
    format: "int",
    thresholds: { warn: 1, bad: 1 },
  },
  olt_cdata_alarms_active: {
    name: "olt_cdata_alarms_active",
    kind: "scalar",
    section: "olt",
    format: "int",
    thresholds: { warn: 1, bad: 1 },
  },
  olt_cdata_cpu_pct: {
    name: "olt_cdata_cpu_pct",
    kind: "scalar",
    section: "olt",
    unit: "%",
    format: "%",
    thresholds: { warn: 75, bad: 90 },
  },
  olt_cdata_ram_pct: {
    name: "olt_cdata_ram_pct",
    kind: "scalar",
    section: "olt",
    unit: "%",
    format: "%",
    thresholds: { warn: 75, bad: 90 },
  },
  olt_cdata_temp_c: {
    name: "olt_cdata_temp_c",
    kind: "scalar",
    section: "olt",
    unit: "°C",
    format: "°C",
  },
  olt_cdata_uptime_s: {
    name: "olt_cdata_uptime_s",
    kind: "scalar",
    section: "olt",
    unit: "s",
    format: "uptime",
  },
  olt_cdata_onu_rx_power_dbm: {
    name: "olt_cdata_onu_rx_power_dbm",
    kind: "trend",
    section: "olt",
    category: "power",
    unit: "dBm",
    format: "dBm",
    seriesKey: "pon",
  },
}
