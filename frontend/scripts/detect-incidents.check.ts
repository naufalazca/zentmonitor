import assert from "node:assert/strict"

import { detectIncidents } from "../lib/incidents.ts"
import type {
  AvailabilityReport,
  AvailabilitySegment,
  Incident,
} from "../lib/api.ts"

const NOW = Date.now()
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()
const HOUR = 3600_000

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
    up_seconds: 0,
    down_seconds: 0,
    unknown_seconds: 0,
    observed_seconds: 0,
    coverage_pct: 100,
    downtime_pct: 0,
  }
}

function report(devices: AvailabilityReport["devices"]): AvailabilityReport {
  return {
    from: iso(-48 * HOUR),
    to: iso(0),
    range_seconds: 48 * HOUR,
    devices,
    total: {
      up_seconds: 0,
      down_seconds: 0,
      unknown_seconds: 0,
      observed_seconds: 0,
      coverage_pct: 100,
      downtime_pct: 0,
    },
  }
}

let seq = 0
function incident(partial: Partial<Incident>): Incident {
  seq += 1
  return {
    id: `inc-${seq}`,
    target_id: "1",
    started_at: iso(-10 * HOUR),
    ended_at: iso(-9 * HOUR),
    rfo: "rfo",
    created_by: null,
    updated_by: null,
    created_at: iso(-10 * HOUR),
    updated_at: iso(-10 * HOUR),
    ...partial,
  }
}

// down without RFO
{
  const seg: AvailabilitySegment = {
    status: "down",
    start: iso(-2 * HOUR),
    end: iso(-1 * HOUR),
  }
  const rows = detectIncidents(report([device("1", [seg])]), [])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].incidentId, null)
  assert.equal(rows[0].ongoing, false)
  assert.equal(rows[0].rfo, "")
}

// down + overlapping RFO
{
  const seg: AvailabilitySegment = {
    status: "down",
    start: iso(-2 * HOUR),
    end: iso(-1 * HOUR),
  }
  const inc = incident({
    started_at: iso(-2.5 * HOUR),
    ended_at: iso(-0.5 * HOUR),
  })
  const rows = detectIncidents(report([device("1", [seg])]), [inc])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].incidentId, inc.id)
  assert.equal(rows[0].rfo, inc.rfo)
}

// ongoing segment → endedAt null
{
  const seg: AvailabilitySegment = { status: "down", start: iso(-1 * HOUR), end: iso(0) }
  const rows = detectIncidents(report([device("1", [seg])]), [])
  assert.equal(rows[0].ongoing, true)
  assert.equal(rows[0].endedAt, null)
}

// unknown ignored
{
  const seg: AvailabilitySegment = {
    status: "unknown",
    start: iso(-2 * HOUR),
    end: iso(-1 * HOUR),
  }
  const rows = detectIncidents(report([device("1", [seg])]), [])
  assert.equal(rows.length, 0)
}

// a manual RFO with no detected down span is not surfaced (healthy range)
{
  const inc = incident({ started_at: iso(-5 * HOUR), ended_at: iso(-4 * HOUR) })
  const rows = detectIncidents(report([device("1", [])]), [inc])
  assert.equal(rows.length, 0)
}

// multi-RFO overlap → most recently updated wins
{
  const seg: AvailabilitySegment = {
    status: "down",
    start: iso(-2 * HOUR),
    end: iso(-1 * HOUR),
  }
  const older = incident({
    started_at: iso(-2 * HOUR),
    ended_at: iso(-1 * HOUR),
    updated_at: iso(-3 * HOUR),
    rfo: "older",
  })
  const newer = incident({
    started_at: iso(-1.5 * HOUR),
    ended_at: iso(-0.5 * HOUR),
    updated_at: iso(-0.2 * HOUR),
    rfo: "newer",
  })
  const rows = detectIncidents(report([device("1", [seg])]), [older, newer])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].incidentId, newer.id)
  assert.equal(rows[0].rfo, "newer")
}

console.log("detectIncidents self-check: ok")
