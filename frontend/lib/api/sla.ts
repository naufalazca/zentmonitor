import { get } from "./client"
import {
  browserTimeZone,
  type AvailabilityDay,
  type AvailabilitySummary,
} from "./availability"
import { type SLASettings } from "./settings"
import { type TargetKind } from "./targets"

export type SLAStatus = "ok" | "breach" | "nodata"

// SoFBreakdown splits a device's raw down time by fault owner. All four keys
// are always present; "uncategorized" is downtime without a recorded SoF.
export type SoFBreakdown = {
  kita: number
  vendor: number
  pelanggan: number
  uncategorized: number
}

export type SLADevice = {
  target_id: string
  name: string
  host: string
  kind: TargetKind
  target_pct: number
  // True when the device carries its own target (targets.sla_target_pct).
  target_override: boolean
  status: SLAStatus
  // Policy-adjusted uptime; null when nothing was observed.
  uptime_pct: number | null
  // Downtime the active SoF policy scores against SLA.
  down_seconds: number
  // Downtime excluded from the penalty (non-SLA SoF).
  excluded_down_seconds: number
  observed_seconds: number
  coverage_pct: number
  // Operator-recorded incidents overlapping the period for this device.
  incident_count: number
  sof_breakdown: SoFBreakdown
  // Per-day strip, oldest first, already bucketed in the report timezone.
  days: AvailabilityDay[]
}

export type SLATotal = AvailabilitySummary & {
  target_pct: number
  status: SLAStatus
  devices_ok: number
  devices_breach: number
  devices_nodata: number
}

export type SLAReport = {
  from: string
  to: string
  timezone: string
  range_seconds: number
  target_pct: number
  min_coverage_pct: number
  sla_policy?: SLASettings
  total: SLATotal
  devices: SLADevice[]
}

export type SLAParams = {
  from: string
  to: string
  tz?: string
}

// fetchSLA returns the backend-computed SLA verdicts for a period. The backend
// reuses the availability pipeline, so every number matches /availability.
export async function fetchSLA(params: SLAParams): Promise<SLAReport> {
  const query = new URLSearchParams({
    from: params.from,
    to: params.to,
    tz: params.tz ?? browserTimeZone(),
  })
  const body = await get<unknown>(`/api/sla?${query.toString()}`)
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { devices?: unknown }).devices)
  ) {
    throw new Error("Invalid API response")
  }
  return body as SLAReport
}
