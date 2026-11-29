import { type Metric } from "@/lib/api"
import { groupBy, toCharts, type ChartSpec } from "./chart"

// OLT (C-DATA) is mostly a live snapshot: ONU counts, alarms, device usage and
// uptime are single numbers, so they render as cards. Only the per-ONU RX power
// is a meaningful time series.
const scalars: Record<
  string,
  { label: string; format?: (v: number) => string }
> = {
  olt_cdata_total_onu: { label: "Total ONU", format: int },
  olt_cdata_registered_onu: { label: "Registered ONU", format: int },
  olt_cdata_online_onu: { label: "Online ONU", format: int },
  olt_cdata_active_onu: { label: "Active ONU", format: int },
  olt_cdata_onu_alarm: { label: "ONU Alarms", format: int },
  olt_cdata_alarms_active: { label: "Active Alarms", format: int },
  olt_cdata_cpu_pct: { label: "CPU", format: pct },
  olt_cdata_ram_pct: { label: "RAM", format: pct },
  olt_cdata_temp_c: {
    label: "Temperature",
    format: (v) => `${v.toFixed(1)} °C`,
  },
  olt_cdata_uptime_s: { label: "Uptime", format: uptime },
}

function int(value: number) {
  return Intl.NumberFormat().format(value)
}

function pct(value: number) {
  return `${value.toFixed(1)}%`
}

function uptime(value: number) {
  const days = Math.floor(value / 86400)
  const hours = Math.floor((value % 86400) / 3600)
  return days > 0 ? `${days}d ${hours}h` : `${hours}h`
}

export type OltCard = { label: string; value: string }

export function buildOltCards(points: Metric[]): OltCard[] {
  const latest = new Map<string, Metric>()
  for (const point of points) {
    if (!scalars[point.metric]) continue
    const current = latest.get(point.metric)
    if (!current || Date.parse(point.ts) > Date.parse(current.ts))
      latest.set(point.metric, point)
  }
  return Object.entries(scalars).flatMap(([metric, spec]) => {
    const point = latest.get(metric)
    return point
      ? [{ label: spec.label, value: (spec.format ?? int)(point.value) }]
      : []
  })
}

const names = { rx: "ONU RX Power" }

export function buildOltCharts(points: Metric[]): ChartSpec[] {
  return toCharts(
    groupBy(points, (p) =>
      p.metric === "olt_cdata_onu_rx_power_dbm" ? "rx" : null
    ),
    names
  )
}
