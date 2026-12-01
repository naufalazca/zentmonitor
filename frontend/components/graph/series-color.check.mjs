import assert from "node:assert/strict"

import { seriesColor } from "./series-color.ts"

const green = "var(--color-success)"
const red = "var(--color-destructive)"

assert.equal(seriesColor("ifInOctets"), green)
assert.equal(seriesColor("ifInErrors"), green)
assert.equal(seriesColor("ifOutOctets"), red)
assert.equal(seriesColor("ifOutErrors"), red)
assert.notEqual(seriesColor("ifIndex"), green)
assert.notEqual(seriesColor("ifIndex"), red)

assert.ok(seriesColor(undefined).startsWith("var("))

const a = seriesColor("mtxrOpticalRxPower")
assert.equal(a, seriesColor("mtxrOpticalRxPower"))
assert.ok(a.startsWith("var("))

console.log("series-color self-check ok")
