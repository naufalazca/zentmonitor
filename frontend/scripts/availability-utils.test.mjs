import assert from "node:assert/strict"
import test from "node:test"

import {
  calendarCells,
  dayBounds,
  monthRange,
  overlapSeconds,
} from "../components/features/availability/availability-utils.ts"

const day = (date) => ({
  date,
  up_seconds: 0,
  down_seconds: 0,
  uptime_pct: null,
  coverage_pct: 0,
  status: "unknown",
  down_events: 0,
})

test("calendar starts Monday-first without inventing no-data days", () => {
  const cells = calendarCells([day("2026-05-01"), day("2026-05-02")])
  assert.equal(cells.length, 6)
  assert.deepEqual(cells.slice(0, 4), [null, null, null, null])
  assert.equal(cells[4].date, "2026-05-01")
  assert.deepEqual(calendarCells([]), [])
})

test("past month range ends at the next local midnight", () => {
  const now = new Date(2026, 5, 15, 12)
  const range = monthRange(-1, now)
  assert.equal(new Date(range.from).getTime(), new Date(2026, 4, 1).getTime())
  assert.equal(new Date(range.to).getTime(), new Date(2026, 5, 1).getTime())
  assert.equal(monthRange(0, now).to, now.toISOString())
})

test("historical outage clips to report bounds, not the current month", () => {
  const range = monthRange(-1, new Date(2026, 5, 15, 12))
  const seconds = overlapSeconds(
    { start: "2026-05-10T10:00:00.000Z", end: "2026-05-10T10:02:00.000Z" },
    new Date(range.from),
    new Date(range.to)
  )
  assert.equal(seconds, 120)
})

test("day detail clips an outage crossing local midnight", () => {
  const bounds = dayBounds("2026-05-10")
  const seconds = overlapSeconds(
    { start: bounds.start.toISOString(), end: bounds.end.toISOString() },
    bounds.start,
    bounds.end
  )
  assert.equal(seconds, 86400)
})
