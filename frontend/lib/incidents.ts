import type { AvailabilityReport, AvailabilitySegment } from "@/lib/api"

// DetectedIncident is an outage as reported by the backend: the span, its
// ongoing flag, and the RFO already joined onto it server-side. It carries no
// derived values, so the UI cannot disagree with the API. incidentId is null
// for a detected-only outage that has no recorded RFO yet.
export type DetectedIncident = {
  // Down segment bounds are unstable across report ranges, so this is only a
  // key for React lists — never persist or cross-reference it.
  key: string
  targetId: string
  name: string
  host: string
  startedAt: string
  endedAt: string | null
  ongoing: boolean
  rfo: string
  incidentId: string | null
}

// detectIncidents flattens the backend's down segments into one row per outage.
// Unknown segments are excluded (a gap is not an outage), and a manual RFO with
// no detected down span never appears, so a healthy range reads as "no downtime".
//
// The backend clips every span to the requested [from,to), so an outage that
// began before the filter would show the filter's midnight as its start. Callers
// fetch a wider lookback and pass the visible `window` here: a span is kept when
// it overlaps the window, and keeps its real (unclipped) start.
export function detectIncidents(
  availability: AvailabilityReport,
  window?: { from: string; to: string }
): DetectedIncident[] {
  const rows: DetectedIncident[] = []
  const winFrom = window ? new Date(window.from).getTime() : -Infinity
  const winTo = window ? new Date(window.to).getTime() : Infinity

  for (const device of availability.devices) {
    const down = device.segments.filter(
      (segment: AvailabilitySegment) =>
        segment.status === "down" &&
        (segment.ongoing ||
          (new Date(segment.end).getTime() > winFrom &&
            new Date(segment.start).getTime() < winTo))
    )
    for (const segment of down) {
      rows.push({
        key: `${device.target_id}:${segment.start}:${segment.end}`,
        targetId: device.target_id,
        name: device.name,
        host: device.host,
        startedAt: segment.start,
        endedAt: segment.ongoing ? null : segment.end,
        ongoing: segment.ongoing,
        rfo: segment.rfo,
        incidentId: segment.incident_id,
      })
    }
  }

  rows.sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  )
  return rows
}

export type IncidentGroup = {
  targetId: string
  name: string
  host: string
  count: number
  downSeconds: number
  startedAt: string
  endedAt: string | null
  ongoing: boolean
  rfo: string
  incidentId: string | null
  spans: DetectedIncident[]
}

// groupIncidents folds all down spans of one device into a single row, so a
// flapping device reads as one card listing its spans instead of N cards.
// Spans stay separate items inside the group because each carries its own RFO.
export function groupIncidents(
  rows: DetectedIncident[],
  now: number = Date.now()
): IncidentGroup[] {
  const groups = new Map<string, IncidentGroup>()

  for (const row of rows) {
    const start = new Date(row.startedAt).getTime()
    const end = row.endedAt ? new Date(row.endedAt).getTime() : now
    let group = groups.get(row.targetId)
    if (!group) {
      group = {
        targetId: row.targetId,
        name: row.name,
        host: row.host,
        count: 0,
        downSeconds: 0,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        ongoing: false,
        rfo: "",
        incidentId: null,
        spans: [],
      }
      groups.set(row.targetId, group)
    }
    group.spans.push(row)
    group.count += 1
    if (!group.rfo && row.rfo) group.rfo = row.rfo
    if (group.incidentId === null && row.incidentId) {
      group.incidentId = row.incidentId
    }
    group.downSeconds += Math.max(0, Math.round((end - start) / 1000))
    if (start < new Date(group.startedAt).getTime()) group.startedAt = row.startedAt
    if (row.ongoing) {
      group.ongoing = true
      group.endedAt = null
    } else if (
      !group.ongoing &&
      row.endedAt &&
      (group.endedAt === null ||
        new Date(row.endedAt).getTime() > new Date(group.endedAt).getTime())
    ) {
      group.endedAt = row.endedAt
    }
  }

  return [...groups.values()]
}
