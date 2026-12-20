import assert from "node:assert/strict"

import { seriesColor } from "../components/features/sensors/series-color.ts"

const green = "var(--color-success)"
const red = "var(--color-destructive)"

assert.equal(seriesColor("ifInOctets", "down"), green)
assert.equal(seriesColor("ifInErrors", "down"), green)
assert.equal(seriesColor("ifOutOctets", "up"), red)
assert.equal(seriesColor("ifOutErrors", "up"), red)
assert.notEqual(seriesColor("ifIndex"), green)
assert.notEqual(seriesColor("ifIndex"), red)

assert.ok(seriesColor(undefined).startsWith("var("))

const a = seriesColor("mtxrOpticalRxPower")
assert.equal(a, seriesColor("mtxrOpticalRxPower"))
assert.ok(a.startsWith("var("))

console.log("series-color self-check ok")
