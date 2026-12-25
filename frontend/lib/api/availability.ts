import { get } from "./client"
import { type SLASettings } from "./settings"
import { type TargetKind } from "./targets"

// AvailabilitySummary is device-time: durations add across devices, so the
// aggregate is seconds of one device being up/down, not an average of percents.
export type AvailabilitySummary = {
  up_seconds: number
  down_seconds: number
  excluded_down_seconds: number
  observed_seconds: number
  coverage_pct: number
  // Null when nothing was observed (no samples to judge downtime).
  downtime_pct: number | null
  // Complement of downtime_pct; computed by the backend for display.
  uptime_pct: number | null
}

export type AvailabilitySegment = {
  status: "down"
  // Local calendar day the span starts, already bucketed by the backend.
  date: string
  // UTC ISO-8601 bounds. Format in the browser's local zone for display.
  start: string
  end: string
  duration_seconds: number
  // The operator RFO recorded over this span, if any. Joined server-side.
  incident_id: string | null
  rfo: string
  // Segment of Fault from the overlapping incident, if recorded.
  sof?: string
  // Whether this segment counts toward SLA downtime under the active policy.
  sla_counted: boolean
  // The span is still open at the report's end bound.
  ongoing: boolean
}

export type AvailabilityDay = {
  // Local YYYY-MM-DD.
  date: string
  up_seconds: number
  down_seconds: number
  excluded_down_seconds: number
  // Null when coverage is below the "observed" threshold.
  uptime_pct: number | null
  coverage_pct: number
  status: "up" | "degraded" | "down" | "unknown"
  down_events: number
}

export type TargetAvailability = AvailabilitySummary & {
  target_id: string
  name: string
  host: string
  kind: TargetKind
  // Down/unknown spans only; up time stays in the summary. Empty when none.
  segments: AvailabilitySegment[]
  // One cell per local day in range, oldest first. Backend-computed.
  days: AvailabilityDay[]
  current_status: "up" | "down" | "unknown"
  // UTC ISO-8601 start of the current status run; null when unobserved.
  current_since: string | null
  current_seconds: number
}

export type AvailabilityReport = {
  from: string
  to: string
  // IANA zone the days were bucketed in.
  timezone: string
  range_seconds: number
  // Dense list of local dates covered, oldest first.
  days: string[]
  devices: TargetAvailability[]
  total: AvailabilitySummary
  sla_policy?: SLASettings
}

export type AvailabilityParams = {
  // ISO-8601 timestamps with offset, already converted to the browser's zone.
  from: string
  to: string
  // Browser IANA zone so backend day cells split at local midnight. Defaults
  // to the browser's own zone.
  tz?: string
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

// fetchAvailability returns the backend-computed downtime breakdown for a time
// range. All aggregation happens server-side; the UI only renders it.
export async function fetchAvailability(
  params: AvailabilityParams
): Promise<AvailabilityReport> {
  const query = new URLSearchParams({
    from: params.from,
    to: params.to,
    tz: params.tz ?? browserTimeZone(),
  })
  const body = await get<unknown>(
    `/api/metrics/availability?${query.toString()}`
  )
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { devices?: unknown }).devices)
  ) {
    throw new Error("Invalid API response")
  }
  return body as AvailabilityReport
}
