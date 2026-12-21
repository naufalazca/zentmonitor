import type { MetricView } from "../types.ts"

// MikroTik (RouterOS) presentation. Metric names come from
// backend/snmpoid/mikrotik/profile.json and the mtxrGaugeTable rows. Nothing
// here is referenced by name elsewhere — change a metric's look by editing this
// file, and only MikroTik devices change.
export const mikrotikViews: Record<string, MetricView> = {
  // mtxrHl* scalars (health)
  mtxrHlProcessorTemperature: {
    name: "mtxrHlProcessorTemperature",
    kind: "trend",
    section: "health",
    category: "temperature",
    unit: "°C",
    format: "°C",
    merge: { id: "cpu-temperature", label: "CPU Temperature", line: "CPU" },
  },
  mtxrHlProcessorFrequency: { name: "mtxrHlProcessorFrequency", kind: "hidden" },
  mtxrHlPowerSupplyState: {
    name: "mtxrHlPowerSupplyState",
    kind: "state",
    section: "health",
    merge: { id: "psu-state", label: "PSU State", line: "PSU 1", anyUp: true },
    stateTrue: "up",
  },
  mtxrHlBackupPowerSupplyState: {
    name: "mtxrHlBackupPowerSupplyState",
    kind: "state",
    section: "health",
    merge: { id: "psu-state", label: "PSU State", line: "PSU 2", anyUp: true },
    stateTrue: "up",
  },
  mtxrHlFanSpeed1: {
    name: "mtxrHlFanSpeed1",
    kind: "trend",
    section: "health",
    unit: "rpm",
    format: "rpm",
    merge: { id: "fan", label: "Fan", line: "Fan 1" },
  },
  mtxrHlFanSpeed2: {
    name: "mtxrHlFanSpeed2",
    kind: "trend",
    section: "health",
    unit: "rpm",
    format: "rpm",
    merge: { id: "fan", label: "Fan", line: "Fan 2" },
  },

  // mtxrGaugeTable rows: the gauge's row name is the metric name.
  "board-temperature1": {
    name: "board-temperature1",
    kind: "trend",
    section: "health",
    category: "temperature",
    unit: "°C",
    format: "°C",
    merge: { id: "board-temperature", label: "Board Temperature", line: "Board 1" },
  },
  "board-temperature2": {
    name: "board-temperature2",
    kind: "trend",
    section: "health",
    category: "temperature",
    unit: "°C",
    format: "°C",
    merge: { id: "board-temperature", label: "Board Temperature", line: "Board 2" },
  },
  "cpu-temperature": { name: "cpu-temperature", kind: "hidden" },
  "fan1-speed": { name: "fan1-speed", kind: "hidden" },
  "fan2-speed": { name: "fan2-speed", kind: "hidden" },
  "fan-state": {
    name: "fan-state",
    kind: "state",
    section: "health",
    merge: { id: "fan", label: "Fan", line: "Status" },
    stateTrue: "up",
  },
  "psu1-state": { name: "psu1-state", kind: "hidden" },
  "psu2-state": { name: "psu2-state", kind: "hidden" },

  // Per-interface optical (interface-health)
  mtxrOpticalRxPower: {
    name: "mtxrOpticalRxPower",
    kind: "trend",
    section: "interfaces",
    category: "power",
    unit: "dBm",
    format: "dBm",
    seriesKey: "ifIndex",
    invert: true,
    line: "RX",
  },
  mtxrOpticalTxPower: {
    name: "mtxrOpticalTxPower",
    kind: "trend",
    section: "interfaces",
    category: "power",
    unit: "dBm",
    format: "dBm",
    seriesKey: "ifIndex",
    invert: true,
    line: "TX",
  },
  mtxrOpticalTemperature: {
    name: "mtxrOpticalTemperature",
    kind: "trend",
    section: "interfaces",
    category: "temperature",
    unit: "°C",
    format: "°C",
    seriesKey: "ifIndex",
  },
}
