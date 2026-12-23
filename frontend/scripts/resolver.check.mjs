import assert from "node:assert/strict"

import { createMetricResolver } from "../components/features/sensors/views/resolver.ts"

// Generic default: known metric gets its template unit/kind.
const generic = createMetricResolver()
assert.equal(generic.resolve("ifInOctets").unit, "bps")
assert.equal(generic.resolve("ifInOctets").direction, "down")
assert.equal(generic.resolve("ifOutOctets").direction, "up")
assert.equal(generic.resolve("ifOperStatus").kind, "link")
assert.equal(generic.resolve("hrProcessorLoad").unit, "%")

// Merge identity comes from the template, not the backend's sensor map.
const ping = generic.resolve("icmp.rtt_avg_ms")
assert.equal(ping.merge?.id, "ping")
assert.equal(ping.section, "latency")
assert.equal(ping.thresholds?.bad, 80)
assert.equal(generic.resolve("icmp.loss_pct").merge, undefined)
assert.equal(generic.resolve("icmp.loss_pct").section, "latency")
// Primary ping metrics render as cards; min/max/stddev are fetched but hidden.
assert.equal(ping.card, true)
assert.equal(generic.resolve("icmp.rtt_min_ms").card, undefined)
assert.equal(generic.resolve("icmp.rtt_min_ms").fetch, true)
assert.equal(generic.resolve("hrProcessorLoad").card, undefined)

// Vendor template layers on top of the generic set.
const mikrotik = createMetricResolver({ vendor: "mikrotik" })
assert.equal(mikrotik.resolve("mtxrOpticalRxPower").unit, "dBm")
assert.equal(mikrotik.resolve("mtxrOpticalRxPower").invert, true)
assert.equal(mikrotik.resolve("mtxrOpticalRxPower").line, "RX")
assert.equal(mikrotik.resolve("mtxrHlPowerSupplyState").kind, "state")
assert.equal(mikrotik.resolve("board-temperature1").merge?.id, "board-temperature")

// OLT template is always present (script targets have no vendor field).
assert.equal(generic.resolve("olt_cdata_cpu_pct").kind, "scalar")
assert.equal(generic.resolve("olt_cdata_onu_rx_power_dbm").category, "power")
assert.equal(generic.resolve("olt_cdata_onu_rx_power_dbm").section, "redaman-pelanggan")
assert.equal(generic.resolve("olt_cdata_registered_onu").section, "olt-status")
assert.equal(generic.resolve("olt_cdata_online_onu").section, "olt-status")
assert.equal(generic.resolve("olt_cdata_onu_alarm").section, "olt-status")
assert.equal(generic.resolve("olt_cdata_cpu_pct").section, "cpu")
assert.equal(generic.resolve("olt_cdata_ram_pct").section, "memory")
assert.equal(generic.resolve("olt_cdata_uptime_s").section, "availability")
// The formatter flips dBm back, so the resolver must invert it even though the
// OLT template only names the unit (no explicit invert flag).
assert.equal(generic.resolve("olt_cdata_onu_rx_power_dbm").invert, true)

// Hidden set is derived from templates.
assert.ok(generic.hidden.has("icmp.up") === false)
assert.ok(generic.hidden.has("sysDescr"))
assert.ok(mikrotik.hidden.has("mtxrHlProcessorFrequency"))

// Device override wins over the vendor template and can un-hide a metric.
const override = createMetricResolver({
  vendor: "mikrotik",
  override: {
    "mtxrHlProcessorFrequency": { kind: "scalar", section: "cpu" },
    sysUpTime: { kind: "hidden" },
  },
})
assert.equal(override.resolve("mtxrHlProcessorFrequency").kind, "scalar")
assert.equal(override.hidden.has("mtxrHlProcessorFrequency"), false)
assert.ok(override.hidden.has("sysUpTime"))

// Unknown metric: sane fallback + inferred unit, never a crash.
const unknown = generic.resolve("some-vendor-gauge-temp")
assert.equal(unknown.kind, "trend")
assert.equal(unknown.unit, "°C")

console.log("metric-view resolver self-check ok")
