import type {
  AvailabilityReport,
  AvailabilitySegment,
  Incident,
} from "@/lib/api"

// DetectedIncident is an outage composed client-side: the time span comes from
// polling-derived down segments (auto), the RFO from a manual Incident that
// overlaps it (or none). Detected-only rows have no stored id, so they cannot
// be edited or exported as PDF until an RFO is recorded.
export type DetectedIncident = {
  // Down segment ids are unstable across report ranges, so this is only a key
  // for React lists — never persist or cross-reference it.
  key: string
  targetId: string
  name: string
  host: string
  startedAt: string
  endedAt: string | null
  ongoing: boolean
  rfo: string
  // Stored Incident id when an RFO overlays this span; null for detected-only.
  incidentId: string | null
}

function overlaps(incident: Incident, segment: AvailabilitySegment): boolean {
  const segStart = new Date(segment.start).getTime()
  const segEnd = new Date(segment.end).getTime()
  const incStart = new Date(incident.started_at).getTime()
  const incEnd = incident.ended_at
    ? new Date(incident.ended_at).getTime()
    : Infinity
  return incStart < segEnd && incEnd > segStart
}

function latestIncident(incidents: Incident[]): Incident | null {
  let best: Incident | null = null
  for (const incident of incidents) {
    if (
      !best ||
      new Date(incident.updated_at).getTime() >
        new Date(best.updated_at).getTime()
    ) {
      best = incident
    }
  }
  return best
}

// detectIncidents composes auto-detected down spans with the manual RFO that
// overlaps each one. Unknown segments are excluded (a gap is not an outage).
// Only actual downtime becomes an incident: a manual RFO with no detected down
// span is not shown, so a healthy range reads as "no downtime".
export function detectIncidents(
  availability: AvailabilityReport,
  incidents: Incident[]
): DetectedIncident[] {
  const rows: DetectedIncident[] = []

  for (const device of availability.devices) {
    const down = device.segments.filter((segment) => segment.status === "down")
    for (const segment of down) {
      const overlay = latestIncident(
        incidents.filter(
          (incident) =>
            incident.target_id === device.target_id &&
            overlaps(incident, segment)
        )
      )
      // A down span is "ongoing" when its observed end is at or past now.
      // A short grace absorbs clock skew between report generation and render.
      const ongoing = new Date(segment.end).getTime() >= Date.now() - 60_000
      rows.push({
        key: `${device.target_id}:${segment.start}:${segment.end}`,
        targetId: device.target_id,
        name: device.name,
        host: device.host,
        startedAt: segment.start,
        endedAt: ongoing ? null : segment.end,
        ongoing,
        rfo: overlay?.rfo ?? "",
        incidentId: overlay?.id ?? null,
      })
    }
  }

  rows.sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  )
  return rows
}
