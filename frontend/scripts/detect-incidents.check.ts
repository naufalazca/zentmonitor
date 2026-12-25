import assert from "node:assert/strict"

import { detectIncidents, groupIncidents } from "../lib/incidents.ts"
import type { AvailabilityReport, AvailabilitySegment } from "../lib/api/index.ts"

const NOW = Date.now()
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()
const HOUR = 3600_000

function segment(partial: Partial<AvailabilitySegment>): AvailabilitySegment {
  return {
    status: "down",
    date: "2026-12-01",
    start: iso(-2 * HOUR),
    end: iso(-1 * HOUR),
    duration_seconds: 3600,
    incident_id: null,
    rfo: "",
    ongoing: false,
    ...partial,
  }
}

function device(
  targetId: string,
  segments: AvailabilitySegment[]
): AvailabilityReport["devices"][number] {
  return {
    target_id: targetId,
    name: `dev-${targetId}`,
    host: `10.0.0.${targetId}`,
    kind: "icmp",
    segments,
    days: [],
    current_status: "up",
    current_since: iso(-HOUR),
    current_seconds: 3600,
    up_seconds: 0,
    down_seconds: 0,
    observed_seconds: 0,
    coverage_pct: 100,
    downtime_pct: 0,
    uptime_pct: 100,
  }
}

function report(devices: AvailabilityReport["devices"]): AvailabilityReport {
  return {
    from: iso(-48 * HOUR),
    to: iso(0),
    timezone: "Asia/Jakarta",
    range_seconds: 48 * HOUR,
    days: ["2026-12-01", "2026-12-02"],
    devices,
    total: {
      up_seconds: 0,
      down_seconds: 0,
      observed_seconds: 0,
      coverage_pct: 100,
      downtime_pct: 0,
      uptime_pct: 100,
    },
  }
}

// down without RFO → row kept, cause empty, not ongoing
{
  const rows = detectIncidents(report([device("1", [segment({})])]))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].incidentId, null)
  assert.equal(rows[0].rfo, "")
  assert.equal(rows[0].ongoing, false)
  assert.equal(rows[0].endedAt, segment({}).end)
}

// down with server-joined RFO → cause passes through untouched
{
  const rows = detectIncidents(
    report([
      device("1", [
        segment({
          incident_id: "inc-1",
          rfo: "kabel putus",
          startedAt: undefined,
        } as Partial<AvailabilitySegment>),
      ]),
    ])
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].incidentId, "inc-1")
  assert.equal(rows[0].rfo, "kabel putus")
}

// ongoing seg → endedAt null
{
  const rows = detectIncidents(
    report([
      device("1", [segment({ start: iso(-HOUR), end: iso(0), ongoing: true })]),
    ])
  )
  assert.equal(rows[0].ongoing, true)
  assert.equal(rows[0].endedAt, null)
}

// newest first across devices
{
  const old = segment({ start: iso(-10 * HOUR), end: iso(-9 * HOUR) })
  const fresh = segment({ start: iso(-2 * HOUR), end: iso(-1 * HOUR) })
  const rows = detectIncidents(
    report([device("1", [old]), device("2", [fresh])])
  )
  assert.deepEqual(
    rows.map((row) => row.targetId),
    ["2", "1"]
  )
}

// 4 flapping spans of one device → one group, 2 spans on another → 1 row each
{
  const spans = [0, 1, 2, 3].map((i) =>
    segment({ start: iso(-(10 - i) * HOUR), end: iso(-(10 - i) * HOUR + 600_000) })
  )
  const rows = detectIncidents(
    report([device("1", spans), device("2", [segment({})])])
  )
  const groups = groupIncidents(rows)
  assert.equal(groups.length, 2)
  const g1 = groups.find((g) => g.targetId === "1")!
  assert.equal(g1.count, 4)
  assert.equal(g1.spans.length, 4)
  assert.equal(g1.ongoing, false)
  // first span is the oldest, last is the newest
  assert.equal(g1.startedAt, spans[0].start)
  assert.equal(g1.endedAt, spans[3].end)
  assert.equal(g1.downSeconds, 4 * 600)
}

// ongoing span keeps the group "berlangsung" with endedAt null
{
  const rows = detectIncidents(
    report([
      device("1", [
        segment({ start: iso(-3 * HOUR), end: iso(-2 * HOUR) }),
        segment({ start: iso(-HOUR), end: iso(0), ongoing: true }),
      ]),
    ])
  )
  const [group] = groupIncidents(rows)
  assert.equal(group.count, 2)
  assert.equal(group.ongoing, true)
  assert.equal(group.endedAt, null)
}

console.log("detectIncidents self-check: ok")

// window keeps real start of an outage that began before the window, drops ones fully outside
{
  const rows = detectIncidents(
    report([
      device("1", [
        segment({ start: iso(-30 * HOUR), end: iso(-10 * HOUR) }),
        segment({ start: iso(-90 * HOUR), end: iso(-80 * HOUR) }),
      ]),
    ]),
    { from: iso(-24 * HOUR), to: iso(0) }
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].startedAt, iso(-30 * HOUR))
}
