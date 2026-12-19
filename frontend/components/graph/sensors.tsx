"use client"

import { useState } from "react"
import { ChevronRight, Rows3, Search } from "lucide-react"

import { type Metric, type MetricGroup } from "@/lib/api"

import {
  defaultResolver,
  formatBytes,
  formatWithUnit,
  freshnessLabel,
  makeChart,
  type Chart,
  type MetricResolver,
} from "./chart"

// One line of a sensor. Interfaces pair download+upload (and RX+TX power)
// into one sensor, exactly like a PRTG traffic sensor: one row, one chart,
// two lines.
export type SensorLine = { metric: string; seriesId: string }

export type Sensor = {
  key: string
  group: string
  label: string
  valueLines: { text: string; tone?: "download" | "upload" }[]
  spokenText: string
  series: SensorLine[]
  strip?: string
  section?: string
  ts: string
  status?: "up" | "down" | "warning"
  // Sparkline drawn from the live window; no additional request per row.
  spark?: { values: number[]; unit: string }
}

// A metric's display section, or null when it is never a sensor row on its own
// (hidden housekeeping, link state/speed folded into the traffic row). Scalar,
// state, capacity and volume metrics still get a catalog placeholder row, so
// this stays permissive; the trend-bucket loop filters by kind separately.
function groupFor(
  metric: string,
  groupOf: Map<string, string>,
  resolver: MetricResolver
): string | null {
  const group = groupOf.get(metric) ?? "other"
  const view = resolver.resolve(metric, group)
  if (view.kind === "hidden" || view.kind === "link") return null
  return view.section ?? group
}

export const sensorGroupOrder = [
  "system",
  "cpu",
  "memory",
  "interfaces",
  "interface-health",
  "health",
  "latency",
  "availability",
  "olt",
  "other",
]

// Sections are what the table shows as group headers. Optical/module health is
// keyed by ifIndex just like traffic, so both live under "Interfaces" rather
// than splitting one physical port across two headings.
export const sensorSections = [
  { key: "system", label: "System" },
  { key: "cpu", label: "CPU" },
  { key: "memory", label: "Memory" },
  { key: "interfaces", label: "Interfaces" },
  { key: "health", label: "Health" },
  { key: "latency", label: "Latency" },
  { key: "availability", label: "Availability" },
  { key: "olt", label: "OLT" },
  { key: "other", label: "Other" },
]

export function sectionFor(group: string): string {
  if (group === "interface-health") return "interfaces"
  return sensorSections.some((section) => section.key === group)
    ? group
    : "other"
}

// Row labels for a metric's category, kept out of the templates so a vendor can
// reuse the same category with its own wording later.
const categoryNames: Record<string, string> = {
  traffic: "Traffic",
  errors: "Errors",
  power: "Optical",
  temperature: "Temperature",
  health: "Optical",
}
const categoryRank = ["traffic", "errors", "power", "temperature", "health"]

// Interface health is one sensor per port: module temperature and RX/TX power
// live on the same SFP, so they share a row and a chart, PRTG-style.
const interfaceHealthCategory = "health"

function lastBySeries(chart: Chart) {
  const rows = [...chart.data].sort(
    (a, b) => Number(a.timestamp) - Number(b.timestamp)
  )
  const out = new Map<string, { value: number; ts: number }>()
  for (const series of chart.series) {
    for (let i = rows.length - 1; i >= 0; i--) {
      const value = rows[i][series.key]
      if (!Number.isFinite(value)) continue
      out.set(series.key, { value, ts: Number(rows[i].timestamp) })
      break
    }
  }
  return out
}

type Tone = Sensor["valueLines"][number]["tone"]

function shortLabel(
  series: Chart["series"][number],
  strip: string | undefined,
  resolver: MetricResolver
): { text: string; spoken: string; tone?: Tone } {
  const view = resolver.resolve(series.metric)
  // Traffic direction comes from the template, not the metric name prefix.
  if (view.direction === "down")
    return { text: "↓", spoken: view.label ?? "Download", tone: "download" }
  if (view.direction === "up")
    return { text: "↑", spoken: view.label ?? "Upload", tone: "upload" }
  if (view.line) return { text: view.line, spoken: view.line }
  const label = strip ? series.label.replace(` · ${strip}`, "") : series.label
  return { text: label, spoken: label }
}

function sparkFor(chart: Chart, key: string): Sensor["spark"] {
  const series = chart.series.find((item) => item.key === key)
  if (!series) return undefined
  const values = chart.data
    .map((row) => row[key])
    .filter((value) => Number.isFinite(value))
  return { values: values.slice(-40), unit: series.unit }
}

function combinedSensor(
  key: string,
  group: string,
  label: string,
  chart: Chart,
  strip: string | undefined,
  resolver: MetricResolver
): Sensor | null {
  const section = strip
  const latest = lastBySeries(chart)
  const ordered = [...chart.series]
    .filter((series) => latest.has(series.key))
    .sort((a, b) => a.label.localeCompare(b.label, "id-ID"))
  if (!ordered.length) return null
  const values = ordered.map((series) => {
    const sample = latest.get(series.key)!
    return {
      series,
      ts: sample.ts,
      full: formatWithUnit(sample.value, series.unit),
      short: shortLabel(series, strip, resolver),
    }
  })
  return {
    key,
    group,
    label,
    valueLines: values.map((item) => ({
      text: `${item.short.text} ${item.full}`,
      tone: item.short.tone,
    })),
    spokenText: values
      .map((item) => `${item.short.spoken} ${item.full}`)
      .join(", "),
    series: ordered.map((series) => ({
      metric: series.metric,
      seriesId: series.seriesId,
    })),
    strip,
    section,
    ts: new Date(Math.max(...values.map((item) => item.ts))).toISOString(),
    spark: sparkFor(chart, ordered[0].key),
  }
}

// The backend marks metrics that share a sensor row (Board Temperature 1+2,
// PSU 1+2, the ping family) with a common `sensor` id. One row, one chart,
// one line per metric — the same shape an interface traffic sensor has.
type MergedSpec = {
  id: string
  label: string
  group: string
  lines: { metric: string; series: string; display: string }[]
}

function mergedSpecs(available: MetricGroup[], resolver: MetricResolver) {
  const specs = new Map<string, MergedSpec>()
  const metricToSensor = new Map<string, string>()
  for (const group of available) {
    for (const metric of group.metrics) {
      const view = resolver.resolve(metric.name, group.group, metric.display)
      if (!view.merge) continue
      metricToSensor.set(metric.name, view.merge.id)
      const spec = specs.get(view.merge.id) ?? {
        id: view.merge.id,
        label: view.merge.label,
        // The section is the template's, so the ping family stays under
        // Latency even though its group is System.
        group: view.section ?? group.group,
        lines: [],
      }
      spec.lines.push({
        metric: metric.name,
        series: view.merge.line,
        display: metric.display,
      })
      specs.set(view.merge.id, spec)
    }
  }
  return { specs, metricToSensor }
}

function mergedSensors(
  points: Metric[],
  available: MetricGroup[],
  resolver: MetricResolver
): { sensors: Sensor[]; covered: Set<string> } {
  const { specs, metricToSensor } = mergedSpecs(available, resolver)
  const sensors: Sensor[] = []
  if (!specs.size) return { sensors, covered: new Set() }
  const history = new Map<string, Metric[]>()
  for (const point of points) {
    const list = history.get(point.metric) ?? []
    list.push(point)
    history.set(point.metric, list)
  }
  for (const list of history.values())
    list.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))

  for (const spec of specs.values()) {
    const latest = spec.lines
      .map((line) => ({ line, point: history.get(line.metric)?.at(-1) }))
      .filter((item) => item.point !== undefined) as {
      line: MergedSpec["lines"][number]
      point: Metric
    }[]
    if (!latest.length) continue
    let status: Sensor["status"] | undefined
    const valueLines = latest.map(({ line, point }) => {
      const view = resolver.resolve(line.metric, spec.group, line.display)
      // State rows arrive pre-rendered ("OK"/"Fail") because the gauge and
      // scalar families encode failure oppositely — trust the backend instead
      // of re-deriving it from the raw number here.
      const failed =
        view.kind === "state" &&
        (point.display_value ? point.display_value !== "OK" : point.value === 0)
      const exceeded = view.thresholds
        ? point.value >= view.thresholds.bad
        : false
      if (failed || exceeded) status = "down"
      const text =
        point.display_value ||
        formatWithUnit(point.value, view.unit ?? "")
      return { text: `${line.series} ${text}` }
    })
    const ts = latest
      .map(({ point }) => Date.parse(point.ts))
      .reduce((max, time) => Math.max(max, time), 0)
    sensors.push({
      key: `merged|${spec.id}`,
      group: spec.group,
      label: spec.label,
      valueLines,
      spokenText: valueLines.map((line) => line.text).join(", "),
      series: latest.map(({ line }) => ({ metric: line.metric, seriesId: "" })),
      ts: new Date(ts).toISOString(),
      status,
      spark: {
        values: (history.get(latest[0].line.metric) ?? [])
          .slice(-40)
          .map((point) => point.value),
        unit: resolver.resolve(latest[0].line.metric).unit ?? "",
      },
    })
  }
  return { sensors, covered: new Set(metricToSensor.keys()) }
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days) return `${days} hari ${hours} jam`
  if (hours) return `${hours} jam ${minutes} mnt`
  return `${minutes} mnt`
}

// Availability is device uptime, not a second "OK" badge: the status column
// already carries reachability. sysUpTime is TimeTicks (centiseconds). An
// ICMP-only target has no sysUpTime, so it keeps the reachability row.
function availabilitySensor(
  points: Metric[],
  resolver: MetricResolver
): Sensor | null {
  // The uptime metric is the scalar availability view (sysUpTime today); the
  // template, not a literal, names it.
  const uptimeMetric = [...new Set(points.map((point) => point.metric))].find(
    (metric) => {
      const view = resolver.resolve(metric)
      return view.kind === "scalar" && view.section === "availability"
    }
  )
  const history = uptimeMetric
    ? points
        .filter((point) => point.metric === uptimeMetric)
        .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
    : []
  const latest = history[history.length - 1]
  if (latest && uptimeMetric) {
    const view = resolver.resolve(uptimeMetric)
    const seconds = view.scale ? latest.value * view.scale : latest.value
    const text = formatUptime(seconds)
    return {
      key: uptimeMetric,
      group: "availability",
      label: view.label ?? "Uptime",
      valueLines: [{ text }],
      spokenText: `Uptime ${text}`,
      series: [{ metric: uptimeMetric, seriesId: "" }],
      ts: latest.ts,
      spark: {
        values: history.slice(-40).map((point) =>
          view.scale ? point.value * view.scale : point.value
        ),
        unit: view.unit ?? "s",
      },
    }
  }
  return pingSensor(points, resolver)
}

function pingSensor(points: Metric[], resolver: MetricResolver): Sensor | null {
  // Reachability is the availability state metric (icmp.up today).
  const reachMetric = [...new Set(points.map((point) => point.metric))].find(
    (metric) => {
      const view = resolver.resolve(metric)
      return view.kind === "state" && view.section === "availability"
    }
  )
  if (!reachMetric) return null
  const latestPoints = points
    .filter((point) => point.metric === reachMetric)
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  if (!latestPoints.length) return null
  const latest = latestPoints[latestPoints.length - 1]
  const up = latest.value === 1
  const text = up ? "Online" : "Offline"
  return {
    key: reachMetric,
    group: "availability",
    label: "Reachability",
    valueLines: [{ text }],
    spokenText: text,
    series: [{ metric: reachMetric, seriesId: "" }],
    ts: latest.ts,
    status: up ? "up" : "down",
    spark: {
      values: latestPoints.slice(-40).map((point) => point.value),
      unit: "",
    },
  }
}

function placeholderSensors(
  available: MetricGroup[],
  live: Sensor[],
  selected: Set<string>,
  interfaces: [string, string][],
  onuSearch: string,
  resolver: MetricResolver
): Sensor[] {
  const groupOf = new Map<string, string>()
  const displayOf = new Map<string, string>()
  for (const group of available)
    for (const metric of group.metrics) {
      groupOf.set(metric.name, group.group)
      displayOf.set(metric.name, metric.display)
    }
  const covered = new Set(
    live.flatMap((sensor) =>
      sensor.series.map((line) => `${line.metric}|${line.seriesId}`)
    )
  )
  const empty = (
    key: string,
    group: string,
    label: string,
    series: SensorLine[],
    section?: string
  ): Sensor => ({
    key,
    group,
    label,
    valueLines: [{ text: "—" }],
    spokenText: "Tidak ada data",
    series,
    section,
    ts: "",
  })
  const out: Sensor[] = []

  if (!live.some((sensor) => sensor.group === "availability")) {
    // First available scalar is the uptime row, else the reachability state.
    const uptime = [...groupOf.keys()].find((name) => {
      const view = resolver.resolve(name)
      return view.kind === "scalar" && view.section === "availability"
    })
    const reach = [...groupOf.keys()].find((name) => {
      const view = resolver.resolve(name)
      return view.kind === "state" && view.section === "availability"
    })
    const pick = uptime ?? reach
    if (pick)
      out.push(
        empty(
          `catalog|${pick}`,
          "availability",
          resolver.resolve(pick).label ??
            (uptime ? "Uptime" : "Reachability"),
          [{ metric: pick, seriesId: "" }]
        )
      )
  }

  // Traffic series are the per-interface trend metrics of category traffic.
  const octets = [...groupOf.keys()].filter((name) => {
    const view = resolver.resolve(name, groupOf.get(name))
    return (
      view.kind === "trend" &&
      view.category === "traffic" &&
      view.seriesKey === "ifIndex"
    )
  })
  const ports: [string, string][] = interfaces.length ? interfaces : [["", ""]]
  for (const [id, name] of ports) {
    if (id && !selected.has(id)) continue
    const series = octets
      .filter((metric) => !covered.has(`${metric}|${id}`))
      .map((metric) => ({ metric, seriesId: id }))
    if (!series.length) continue
    out.push(
      empty(
        `interface|catalog|${id}`,
        "interfaces",
        "Traffic",
        series,
        name || undefined
      )
    )
  }

  // A merged sensor still gets one row when the device reports nothing: its
  // lines (Board 1+2, PSU 1+2, ping family) belong together either way.
  const { specs, metricToSensor } = mergedSpecs(available, resolver)
  for (const spec of specs.values()) {
    if (live.some((sensor) => sensor.key === `merged|${spec.id}`)) continue
    out.push(
      empty(
        `merged|${spec.id}`,
        spec.group,
        spec.label,
        spec.lines.map((line) => ({ metric: line.metric, seriesId: "" }))
      )
    )
  }

  const byGroup = new Map<string, string[]>()
  for (const [metric] of groupOf) {
    if (metricToSensor.has(metric)) continue
    const target = groupFor(metric, groupOf, resolver)
    if (!target || target === "interfaces" || target === "interface-health")
      continue
    // Availability rows are placed by the block above (uptime or reachability);
    // a generic catalog copy here would duplicate that key.
    if (target === "availability") continue
    if (target === "olt" && onuSearch.trim()) continue
    if ([...covered].some((line) => line.startsWith(`${metric}|`))) continue
    byGroup.set(target, [...(byGroup.get(target) ?? []), metric])
  }
  for (const group of sensorGroupOrder) {
    const metrics = byGroup.get(group)
    if (!metrics) continue
    for (const metric of metrics.sort())
      out.push(
        empty(`catalog|${metric}`, group, displayOf.get(metric) || metric, [
          { metric, seriesId: "" },
        ])
      )
  }
  return out
}

// Format a scalar by its template `format` token, falling back to the shared
// unit formatter. Keeps OLT/health number styling out of a metric-name switch.
function formatScalar(value: number, format?: string, unit?: string): string {
  switch (format) {
    case "int":
      return Intl.NumberFormat("id-ID").format(value)
    case "%":
      return `${value.toFixed(1)}%`
    case "°C":
      return `${value.toFixed(1)} °C`
    case "uptime":
      return formatUptime(value)
    case "bytes":
      return formatBytes(value)
    default:
      return formatWithUnit(value, unit ?? "")
  }
}

// Extra scalar/state/capacity sensors, driven entirely by the template kind.
// Every row uses the same Sensor shape and therefore the same history dialog.
function extraSensors(
  points: Metric[],
  groupOf: Map<string, string>,
  resolver: MetricResolver
): Sensor[] {
  const histories = new Map<string, Metric[]>()
  for (const point of [...points].sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
  )) {
    const history = histories.get(point.metric) ?? []
    history.push(point)
    histories.set(point.metric, history)
  }
  const at = (metric: string) => histories.get(metric) ?? []
  const out: Sensor[] = []

  // Capacity pairs (used/total bytes) are one fill-bar row keyed by labels.name.
  const volumes = new Map<string, { used?: Metric; total?: Metric }>()
  for (const point of points) {
    const view = resolver.resolve(point.metric, groupOf.get(point.metric))
    if (view.kind !== "volume" && view.kind !== "capacity") continue
    if (point.labels?.name === undefined) continue
    const name = String(point.labels.name)
    const slot = view.kind === "capacity" ? "total" : "used"
    const volume = volumes.get(name) ?? {}
    if (!volume[slot] || Date.parse(point.ts) > Date.parse(volume[slot]!.ts))
      volume[slot] = point
    volumes.set(name, volume)
  }
  for (const [name, volume] of volumes) {
    if (!volume.used || !volume.total) continue
    const used = volume.used
    const total = volume.total
    const view = resolver.resolve(used.metric, groupOf.get(used.metric))
    const pct = total.value > 0 ? (used.value / total.value) * 100 : 0
    out.push({
      key: `volume|${name}`,
      group: view.section ?? "memory",
      label: name,
      section: `${pct.toFixed(0)}% terpakai`,
      valueLines: [
        { text: `${formatBytes(used.value)} / ${formatBytes(total.value)}` },
      ],
      spokenText: `${pct.toFixed(0)} persen terpakai`,
      series: [
        { metric: used.metric, seriesId: name },
        { metric: total.metric, seriesId: name },
      ],
      ts: used.ts,
      status: pct >= 90 ? "down" : pct >= 75 ? "warning" : undefined,
      // The used-bytes history only: the same labels.name also carries the
      // percentage trend, which would otherwise win "series_0" and show a "%"
      // sparkline next to a byte row.
      spark: {
        values: points
          .filter(
            (point) =>
              point.metric === used.metric && String(point.labels?.name) === name
          )
          .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
          .slice(-40)
          .map((point) => point.value),
        unit: "B",
      },
    })
  }

  // Scalar and state metrics: one row each, latest sample wins.
  for (const metric of histories.keys()) {
    const view = resolver.resolve(metric, groupOf.get(metric))
    if (view.kind !== "scalar" && view.kind !== "state") continue
    if (view.section === "availability") continue
    if (view.merge) continue
    const history = at(metric)
    const point = history[history.length - 1]
    if (!point) continue
    const unit = view.unit ?? ""
    const ok =
      view.kind === "state"
        ? point.display_value
          ? point.display_value === "OK" || point.display_value === "Up"
          : point.value === (view.stateTrue === "down" ? 0 : 1)
        : undefined
    const text =
      point.display_value ||
      formatScalar(point.value, view.format, unit)
    let status: Sensor["status"] | undefined
    if (ok !== undefined) status = ok ? "up" : "down"
    else if (view.thresholds)
      status =
        point.value >= view.thresholds.bad
          ? "down"
          : point.value >= view.thresholds.warn
            ? "warning"
            : undefined
    out.push({
      key: `extra|${metric}`,
      group: view.section ?? groupOf.get(metric) ?? "other",
      label: view.label ?? (point.display || metric),
      valueLines: [{ text }],
      spokenText:
        ok !== undefined
          ? `${view.label ?? metric} ${ok ? "Normal" : "Gangguan"}`
          : `${view.label ?? metric} ${text}`,
      series: [{ metric, seriesId: "" }],
      ts: point.ts,
      status,
      spark: {
        values: history.slice(-40).map((item) => item.value),
        unit,
      },
    })
  }
  return out.filter((sensor) => sensor.series.length > 0)
}

export function buildSensors(
  points: Metric[],
  groupOf: Map<string, string>,
  selectedInterfaces: string[],
  onuSearch: string,
  available: MetricGroup[] = [],
  interfaces: [string, string][] = [],
  resolver: MetricResolver = defaultResolver
): Sensor[] {
  const selected = new Set(selectedInterfaces)
  const query = onuSearch.trim().toLowerCase()
  // Merged metrics (board 1+2, PSU 1+2, ping family) are consumed by
  // mergedSensors below; drop them here so they never appear as their own row.
  const merged = mergedSensors(points, available, resolver)
  // Only the merged metrics leave the generic passes; `starved` still judges
  // the raw window, otherwise an ICMP-only device (all its rows just merged)
  // would look empty and sprout placeholder rows. A metric is "icmp housekeeping"
  // when its template says latency, or it is the reachability state — not by
  // name prefix.
  const icmpLike = (metric: string) => {
    const view = resolver.resolve(metric, groupOf.get(metric))
    return (
      view.card === true ||
      (view.section === "availability" && view.kind === "state")
    )
  }
  const starved = !points.some((point) => !icmpLike(point.metric))
  if (merged.covered.size)
    points = points.filter((point) => !merged.covered.has(point.metric))
  const byGroup = new Map<string, Metric[]>()
  const interfaceBuckets = new Map<
    string,
    {
      ifIndex: string
      group: string
      category: string
      name: string
      points: Metric[]
    }
  >()
  for (const point of points) {
    const group = groupFor(point.metric, groupOf, resolver)
    if (!group) continue
    if (group === "interfaces" || group === "interface-health") {
      const ifIndex = point.labels?.ifIndex
      if (ifIndex === undefined || !selected.has(String(ifIndex))) continue
      // Interface health keeps its own per-port row (RX/TX + module temp
      // together); traffic/errors/power/temperature each get their own. The
      // original group (not the display section) decides this split.
      const rawGroup = groupOf.get(point.metric)
      const view = resolver.resolve(point.metric, rawGroup)
      const category =
        rawGroup === "interface-health"
          ? interfaceHealthCategory
          : (view.category ?? "traffic")
      const key = `${String(ifIndex)}|${category}`
      const name =
        typeof point.labels?.name === "string" && point.labels.name
          ? point.labels.name
          : `Interface ${String(ifIndex)}`
      const bucket = interfaceBuckets.get(key) ?? {
        ifIndex: String(ifIndex),
        group: rawGroup ?? group,
        category,
        name,
        points: [],
      }
      bucket.points.push(point)
      interfaceBuckets.set(key, bucket)
      continue
    }
    if (group === "olt" && query) {
      const onu = String(point.labels?.onu_name ?? "").toLowerCase()
      if (!onu.includes(query)) continue
    }
    // Only trend metrics become a per-group chart line here. Scalar/state/
    // capacity rows are built by extraSensors, and their catalog placeholders
    // by placeholderSensors; bucketing them here would duplicate every row.
    const kind = resolver.resolve(point.metric, groupOf.get(point.metric)).kind
    if (kind !== "trend") continue
    const bucket = byGroup.get(group)
    if (bucket) bucket.push(point)
    else byGroup.set(group, [point])
  }

  // Link state/speed belong on the port's Traffic row: the Up/Down badge already
  // reports operational state, so a separate "Link Status" row only repeated the
  // port name. Speed is appended as an extra value line instead.
  const linkStatus = new Map<string, boolean>()
  const highSpeed = new Set<string>()
  const lowSpeed = new Map<string, number>()
  const linkSpeed = new Map<string, number>()
  for (const point of points) {
    const n = point.labels?.ifIndex
    const id = n === undefined ? "" : String(n)
    if (!id) continue
    const view = resolver.resolve(point.metric, groupOf.get(point.metric))
    if (view.kind !== "link") continue
    // The link view with stateTrue is the up/down flag; a link view carrying a
    // unit is the speed. A `preferred` speed (ifHighSpeed, already bps) wins
    // over the 32-bit ifSpeed, which saturates near 4.29 Gbps on 10G+ links.
    if (view.stateTrue) linkStatus.set(id, point.value === 1)
    else if (view.unit === "bps") {
      if (view.preferred) {
        highSpeed.add(id)
        linkSpeed.set(id, point.value)
      } else {
        lowSpeed.set(id, point.value)
      }
    }
  }
  for (const [id, speed] of lowSpeed) if (!highSpeed.has(id)) linkSpeed.set(id, speed)

  const interfaceSensors = [...interfaceBuckets.entries()]
    .sort(
      ([, a], [, b]) =>
        a.name.localeCompare(b.name, "id-ID") ||
        categoryRank.indexOf(a.category) - categoryRank.indexOf(b.category)
    )
    .flatMap(([key, bucket]) => {
      if (
        bucket.category === "errors" &&
        bucket.points.every((point) => !point.value)
      ) {
        return []
      }
      const sensor = combinedSensor(
        `interface|${key}`,
        bucket.group,
        categoryNames[bucket.category],
        makeChart(bucket.points, resolver),
        bucket.name,
        resolver
      )
      if (!sensor) return []
      if (bucket.category === "traffic") {
        const up = linkStatus.get(bucket.ifIndex)
        if (up !== undefined) sensor.status = up ? "up" : "down"
        const speed = linkSpeed.get(bucket.ifIndex)
        if (speed) sensor.valueLines.push({ text: `${formatWithUnit(speed, "bps")} link` })
      }
      return [sensor]
    })

  const availability = availabilitySensor(points, resolver)
  const sensors: Sensor[] = availability ? [availability] : []
  for (const group of sensorGroupOrder) {
    if (group === "interfaces" || group === "interface-health") {
      sensors.push(...interfaceSensors.filter((sensor) => sensor.group === group))
      continue
    }
    const groupPoints = byGroup.get(group)
    if (!groupPoints) continue
    const chart = makeChart(groupPoints, resolver)
    const latest = lastBySeries(chart)
    const groupSensors = chart.series
      .filter((series) => latest.has(series.key))
      .map((series) => {
        const sample = latest.get(series.key)!
        const full = formatWithUnit(sample.value, series.unit)
        return {
          key: `${series.metric}|${series.seriesId}|${series.label}`,
          group,
          label: series.label,
          valueLines: [{ text: full }],
          spokenText: full,
          series: [{ metric: series.metric, seriesId: series.seriesId }],
          ts: new Date(sample.ts).toISOString(),
          spark: sparkFor(chart, series.key),
        }
      })
      .sort((a, b) => a.label.localeCompare(b.label, "id-ID"))
    sensors.push(...groupSensors)
  }
  sensors.unshift(...merged.sensors)
  sensors.push(...extraSensors(points, groupOf, resolver))
  if (starved)
    sensors.push(
      ...placeholderSensors(
        available,
        sensors,
        selected,
        interfaces,
        onuSearch,
        resolver
      )
    )
  // Stable group sort: merged rows land next to their group's siblings instead
  // of all piling up at the top.
  const rank = (group: string) => {
    const index = sensorGroupOrder.indexOf(group)
    return index === -1 ? sensorGroupOrder.length : index
  }
  return sensors.sort((a, b) => rank(a.group) - rank(b.group))
}

const statusText = {
  up: "Up",
  down: "Down",
  warning: "Warning",
  stale: "Stale",
  unknown: "No Data",
}

function Sparkline({ sensor }: { sensor: Sensor }) {
  const values = sensor.spark?.values ?? []
  if (values.length < 2)
    return (
      <span className="text-xs text-muted-foreground">Tidak ada grafik</span>
    )
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const points = values
    .map(
      (value, index) =>
        `${(index / (values.length - 1)) * 120},${30 - ((value - min) / range) * 26}`
    )
    .join(" ")
  const down = sensor.status === "down"
  const tone = down ? "text-destructive" : "text-success"
  return (
    <svg
      aria-label={`Tren 30 menit, minimum ${min}, maksimum ${max} ${sensor.spark?.unit ?? ""}`}
      className={`h-9 w-32 overflow-visible ${tone}`}
      role="img"
      viewBox="0 0 120 32"
    >
      <path
        d="M0 30H120"
        fill="none"
        stroke="currentColor"
        strokeOpacity=".2"
      />
      <polyline
        fill="none"
        points={points}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.75"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function SensorRow({
  sensor,
  staleAfterMs,
  onSelect,
  compact,
}: {
  sensor: Sensor
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
  compact: boolean
}) {
  const empty = !sensor.ts
  const fresh = empty ? null : freshnessLabel(sensor.ts, staleAfterMs)
  const stale = fresh?.startsWith("Data lama")
  const state = empty
    ? "unknown"
    : sensor.status === "down"
      ? "down"
      : stale
        ? "stale"
        : (sensor.status ?? "up")
  const tone =
    state === "down"
      ? "bg-destructive text-destructive-foreground"
      : state === "warning" || state === "stale"
        ? "bg-warning text-warning-foreground"
        : state === "unknown"
          ? "bg-muted text-muted-foreground"
          : "bg-success text-success-foreground"
  return (
    <tr className="group border-b border-border/25 last:border-b-0 hover:bg-muted/60">
      <td className="p-0">
        <button
          aria-label={`${sensor.section ? `${sensor.label} ${sensor.section}` : sensor.label}: ${sensor.spokenText}. ${statusText[state]}. Tampilkan grafik.`}
          className={`grid ${compact ? "min-h-12" : "min-h-16"} w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset lg:grid-cols-[minmax(220px,1.5fr)_150px_minmax(190px,1fr)_180px] xl:grid-cols-[minmax(240px,1.6fr)_150px_minmax(210px,1fr)_180px_20px]`}
          onClick={() => onSelect(sensor)}
          type="button"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-9 w-16 shrink-0 items-center justify-center font-mono text-[10px] font-bold uppercase ${tone}`}
            >
              {statusText[state]}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">
                {sensor.label}
              </span>
              {sensor.section ? (
                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                  {sensor.section}
                </span>
              ) : null}
            </span>
          </span>
          <span className="hidden lg:block">
            {compact ? (
              <Sparkline sensor={sensor} />
            ) : (
              <span className="font-mono text-[11px] text-muted-foreground">
                30 menit
              </span>
            )}
          </span>
          <span className="flex flex-col items-end font-mono text-sm font-semibold tabular-nums lg:items-start">
            {empty ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              sensor.valueLines.map((line, index) => (
                <span
                  className={
                    line.tone === "download"
                      ? "text-success"
                      : line.tone === "upload"
                        ? "text-destructive"
                        : undefined
                  }
                  key={`${line.text}-${index}`}
                >
                  {line.text}
                </span>
              ))
            )}
          </span>
          <span className="hidden text-right font-mono text-[11px] text-muted-foreground lg:block">
            {empty ? "Belum ada sampel" : fresh}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="hidden size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 xl:block"
          />
        </button>
      </td>
    </tr>
  )
}

export function SensorGrid({
  sensors,
  staleAfterMs,
  onSelect,
}: {
  sensors: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  const [query, setQuery] = useState("")
  const [group, setGroup] = useState("all")
  const [status, setStatus] = useState("all")
  const [compact, setCompact] = useState(false)
  const sections = sensorSections.filter((section) =>
    sensors.some((sensor) => sectionFor(sensor.group) === section.key)
  )
  const search = query.trim().toLowerCase()
  const filtered = sensors.filter((sensor) => {
    if (group !== "all" && sectionFor(sensor.group) !== group) return false
    const down = sensor.status === "down"
    if (status === "down" && !down) return false
    if (status === "up" && down) return false
    return (
      !search ||
      `${sensor.label} ${sensor.section ?? ""} ${sensor.spokenText}`
        .toLowerCase()
        .includes(search)
    )
  })
  if (!sensors.length) return null
  // Interfaces read as one block per port: the port name is the heading, the
  // traffic/optical/temperature rows sit beneath it. Other groups keep the
  // generic section heading.
  const groups: { key: string; label: string; rows: Sensor[] }[] = []
  for (const section of sensorSections) {
    const rows = filtered.filter(
      (sensor) => sectionFor(sensor.group) === section.key
    )
    if (!rows.length) continue
    if (section.key === "interfaces") {
      const byPort = new Map<string, Sensor[]>()
      for (const sensor of rows) {
        const name = sensor.section ?? section.label
        byPort.set(name, [...(byPort.get(name) ?? []), sensor])
      }
      for (const [name, list] of [...byPort].sort(([a], [b]) =>
        a.localeCompare(b, "id-ID")
      ))
        groups.push({ key: `interfaces|${name}`, label: name, rows: list })
      continue
    }
    groups.push({ key: section.key, label: section.label, rows })
  }
  const picker =
    "h-10 cursor-pointer border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/40 p-3">
        <label className="relative min-w-40 flex-1">
          <span className="sr-only">Cari sensor</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
          />
          <input
            className="h-10 w-full border border-border bg-card pr-3 pl-9 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari sensor atau interface…"
            type="search"
            value={query}
          />
        </label>
        <label>
          <span className="sr-only">Filter grup sensor</span>
          <select
            className={picker}
            onChange={(event) => setGroup(event.target.value)}
            value={group}
          >
            <option value="all">Semua grup</option>
            {sections.map((section) => (
              <option key={section.key} value={section.key}>
                {section.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Filter status sensor</span>
          <select
            className={picker}
            onChange={(event) => setStatus(event.target.value)}
            value={status}
          >
            <option value="all">Semua status</option>
            <option value="up">Up / normal</option>
            <option value="down">Down / alarm</option>
          </select>
        </label>
        <button
          aria-pressed={compact}
          className={`inline-flex h-10 cursor-pointer items-center gap-2 border px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring ${compact ? "bg-primary text-primary-foreground" : "bg-card"}`}
          onClick={() => setCompact((value) => !value)}
          title="Tampilkan grafik mini dan tinggi baris besar"
          type="button"
        >
          <Rows3 aria-hidden="true" className="size-4" />
          {compact ? "Ringkas" : "Grafik"}
        </button>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {filtered.length}/{sensors.length} sensor
        </span>
      </div>
      <div
        aria-hidden="true"
        className={`hidden ${compact ? "grid-cols-[minmax(240px,1.5fr)_150px_minmax(190px,1fr)_180px]" : "grid-cols-[minmax(220px,1.5fr)_150px_minmax(190px,1fr)_180px]"} gap-3 border-b border-border/40 bg-muted/50 px-3 py-2 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase lg:grid xl:grid-cols-[minmax(240px,1.6fr)_150px_minmax(210px,1fr)_180px_20px]`}
      >
        <span>Status / Sensor</span>
        <span>{compact ? "Tren" : "Periode"}</span>
        <span>Nilai terakhir</span>
        <span className="text-right">Diperbarui</span>
        <span className="hidden xl:block" />
      </div>
      <table className="w-full border-collapse">
        <caption className="sr-only">
          Daftar sensor per bagian. Pilih baris untuk membuka grafik riwayat.
        </caption>
        {groups.map((group) => {
          const rows = group.rows
          return (
            <tbody key={group.key}>
              <tr>
                <th
                  className="sticky top-0 border-y border-border bg-muted px-3 py-1.5 text-left font-mono text-[10px] font-bold tracking-[0.14em] uppercase"
                  colSpan={5}
                  scope="rowgroup"
                >
                  {group.label}
                  <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                    {rows.length}
                  </span>
                </th>
              </tr>
              {rows.map((sensor) => (
                <SensorRow
                  compact={compact}
                  key={sensor.key}
                  onSelect={onSelect}
                  sensor={sensor}
                  staleAfterMs={staleAfterMs}
                />
              ))}
            </tbody>
          )
        })}
      </table>
      {!filtered.length ? (
        <p className="p-8 text-center text-sm text-muted-foreground">
          Tidak ada sensor yang cocok dengan filter.
        </p>
      ) : null}
    </div>
  )
}
