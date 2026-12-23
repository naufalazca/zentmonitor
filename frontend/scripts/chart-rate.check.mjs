import assert from "node:assert/strict"

import { ratePoints } from "../components/features/sensors/chart-utils.ts"
import { createMetricResolver } from "../components/features/sensors/views/resolver.ts"

const resolver = createMetricResolver()
const p = (ts, value) => ({ target_id: "t", metric: "ifInErrors", value, ts })

// A counter's first sample has no rate: it must not surface as a 0.
const single = ratePoints([p("2026-12-23T20:00:00Z", 100)], resolver)
assert.equal(single.length, 0)

// Counter reset (value drops) drops that point instead of measuring from zero.
const reset = ratePoints(
  [p("2026-12-23T20:00:00Z", 100), p("2026-12-23T20:05:00Z", 40)],
  resolver
)
assert.equal(reset.length, 0)

// Normal delta becomes /s.
const rate = ratePoints(
  [p("2026-12-23T20:00:00Z", 100), p("2026-12-23T20:05:00Z", 400)],
  resolver
)
assert.equal(rate.length, 1)
assert.equal(rate[0].value, 1)

console.log("chart-rate self-check ok")
