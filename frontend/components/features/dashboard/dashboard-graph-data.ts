import type {
  Device,
  GraphWidgetConfig,
  GraphWidgetDevice,
  Metric,
  MetricGroup,
  SeriesStat,
} from "@/lib/api"

import {
  type ChartSpec,
  type DownSpan,
} from "@/components/features/sensors/chart-types"
import { downSpans } from "@/components/features/sensors/chart-utils"
import { buildChartSpecs } from "@/components/features/sensors/chart-specs"
import { type MetricResolver } from "@/components/features/sensors/views/resolver"
import { buildCards } from "@/components/features/sensors/cards"

export type DeviceData = {
  groups: MetricGroup[]
  points: Metric[]
  stats: SeriesStat[]
  effectiveBucketSeconds?: number
  // The `to` the points were queried with, epoch ms. The chart frame needs the
  // real window; recomputing it from Date.now() would drift from the data.
  to?: number
  loading: boolean
  error: string | null
}

export const emptyData: DeviceData = {
  groups: [],
  points: [],
  stats: [],
  loading: false,
  error: null,
}

export type Pending = { metrics?: string[]; interfaces?: string[] }

// Maps every metric name to its poll group.
export function groupMapOf(groups: MetricGroup[]) {
  const map = new Map<string, string>()
  for (const group of groups)
    for (const metric of group.metrics) map.set(metric.name, group.group)
  return map
}

// Charts still render per poll group: a widget may mix metrics from different
// groups, so bucket the selected points by group and let each builder shape its
// own cards. Scoped per device so series from different devices never merge.
export function chartsFor(
  points: Metric[],
  groupByMetric: Map<string, string>,
  metrics: string[],
  interfaces: string[],
  resolver: MetricResolver
): ChartSpec[] {
  const selected = new Set(metrics)
  if (!selected.size) return []
  const byGroup = new Map<string, Metric[]>()
  for (const point of points) {
    if (!selected.has(point.metric)) continue
    const group = groupByMetric.get(point.metric)
    if (!group) continue
    const bucket = byGroup.get(group)
    if (bucket) bucket.push(point)
    else byGroup.set(group, [point])
  }
  return [...byGroup.entries()].flatMap(([group, values]) =>
    buildChartSpecs(values, group, resolver, { interfaces })
  )
}

// Same contract as SensorDialog: icmp.up is fetched but never plotted as a
// line. Copying its timestamps into every chart lets ChartCard tell a full
// outage ("Perangkat down sepanjang rentang ini") from "no data", while
// downSpans gives each chart the red bands the sensor dialog already draws.
// Value-less rows only, or an icmp series key would collide with a real one.
export function withOutages(
  specs: ChartSpec[],
  points: Metric[],
  range?: DownSpan,
  notBefore?: number
): ChartSpec[] {
  const down = downSpans(points, Date.now())
  const stamps = points
    .filter((point) => point.metric === "icmp.up")
    .map((point) => ({ timestamp: Date.parse(point.ts) }))
    .filter((row) => Number.isFinite(row.timestamp))
  return specs.map((spec) => {
    const seen = new Set(spec.chart.data.map((row) => row.timestamp))
    return {
      ...spec,
      range,
      notBefore,
      chart: {
        ...spec.chart,
        data: [
          ...spec.chart.data,
          ...(down.length
            ? stamps.filter((row) => !seen.has(row.timestamp))
            : []),
        ].sort((a, b) => Number(a.timestamp) - Number(b.timestamp)),
      },
      down,
    }
  })
}

// Latest icmp.up sample says whether the device is reachable right now. With
// no chartable points at all, this is the difference between "nothing was ever
// collected" and "the device is down" — the outage the operator is looking for.
export function isDown(points: Metric[]) {
  let latest: Metric | undefined
  for (const point of points)
    if (
      point.metric === "icmp.up" &&
      (!latest || Date.parse(point.ts) > Date.parse(latest.ts))
    )
      latest = point
  return latest?.value === 0
}

// Scalar/state tiles and template `card` trends come from the selected
// metrics only; the template says which they are, not the poll group.
export function cardsFor(
  points: Metric[],
  groupByMetric: Map<string, string>,
  metrics: string[],
  selected: Set<string>,
  resolver: MetricResolver
) {
  return buildCards(
    points.filter((point) => selected.has(point.metric)),
    (metric) => groupByMetric.get(metric),
    resolver
  )
}

export interface InterfaceChoice {
  id: string
  label: string
}

export function interfaceChoicesFor(
  device: Device | undefined,
  entry: GraphWidgetDevice,
  points: Metric[]
): InterfaceChoice[] {
  const labels = (device?.config?.interface_labels ?? {}) as Record<
    string,
    string
  >
  // The poller label is the freshest name (ifDescr + ifAlias), so it beats the
  // description stored when the device was discovered.
  const fresh = new Map<string, string>()
  for (const point of points) {
    const idx = point.labels?.ifIndex
    const name = point.labels?.name
    if (idx === undefined || typeof name !== "string" || !name) continue
    fresh.set(String(idx), name)
  }
  const labelFor = (id: string) =>
    fresh.get(id) || labels[id] || `Interface ${id}`
  const configured = (device?.config?.interfaces ?? []).map((choice) => ({
    id: String(choice),
    label: labelFor(String(choice)),
  }))
  const fromPoints = [
    ...new Set(points.map((point) => String(point.labels?.ifIndex ?? ""))),
  ]
    .filter(Boolean)
    .map((id) => ({ id, label: labelFor(id) }))
  const base = configured.length ? configured : fromPoints
  const cached = entry.interfaces.map((choice) => ({
    id: choice,
    label: labelFor(choice),
  }))
  const seen = new Set(cached.map((item) => item.id))
  return [...cached, ...base.filter((item) => !seen.has(item.id))]
}

export const defaultGraphConfig: GraphWidgetConfig = {
  devices: [],
}
