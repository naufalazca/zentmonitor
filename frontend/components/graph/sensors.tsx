"use client"

import { useState } from "react"
import { ChevronRight, Rows3, Search } from "lucide-react"

import { type Metric, type MetricGroup } from "@/lib/api"

import {
  formatBytes,
  formatWithUnit,
  freshnessLabel,
  hiddenMetrics,
  isTotalBytes,
  makeChart,
  opticalMetrics,
  unitFor,
  type Chart,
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

// Only housekeeping and duplicate scalar OIDs are omitted. Memory, interface
// state/speed, ICMP and OLT scalars are sensors too, not separate card decks.
// Link state/speed are not traffic: extraSensors renders them as their own
// "Link Status" row, so they must not leak into the interface Traffic bucket.
const skipMetric = new Set([
  "cpu-temperature",
  "fan1-speed",
  "fan2-speed",
  "ifOperStatus",
  "ifSpeed",
  "ifHighSpeed",
])

function groupFor(metric: string, groupOf: Map<string, string>): string | null {
  const group = groupOf.get(metric) ?? "other"
  if (skipMetric.has(metric)) return null
  if (hiddenMetrics.has(metric) || isTotalBytes(metric)) return null
  if (metric.startsWith("icmp.")) return null
  if (/state/i.test(metric) || /sfp/i.test(metric)) return null
  return group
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

const categoryNames: Record<string, string> = {
  traffic: "Traffic",
  errors: "Errors",
  power: "Optical",
  temperature: "Temperature",
  health: "Optical",
}
const categoryRank = ["traffic", "errors", "power", "temperature", "health"]

function categoryFor(metric: string) {
  if (/temp/i.test(metric)) return "temperature"
  if (opticalMetrics.has(metric)) return "power"
  if (/error/i.test(metric)) return "errors"
  return "traffic"
}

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
  strip?: string
): { text: string; spoken: string; tone?: Tone } {
  if (/^ifIn/.test(series.metric))
    return { text: "↓", spoken: "Download", tone: "download" }
  if (/^ifOut/.test(series.metric))
    return { text: "↑", spoken: "Upload", tone: "upload" }
  if (/RxPower/i.test(series.metric)) return { text: "RX", spoken: "RX" }
  if (/TxPower/i.test(series.metric)) return { text: "TX", spoken: "TX" }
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
  strip?: string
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
      short: shortLabel(series, strip),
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

function mergedSpecs(available: MetricGroup[]) {
  const specs = new Map<string, MergedSpec>()
  const metricToSensor = new Map<string, string>()
  for (const group of available) {
    for (const metric of group.metrics) {
      if (!metric.sensor) continue
      metricToSensor.set(metric.name, metric.sensor)
      const spec = specs.get(metric.sensor) ?? {
        id: metric.sensor,
        label: metric.sensor_label || metric.display,
        // The ping family is merged from icmp.* (backend "system") but it is
        // pure latency; keep it out of System so the section names say what
        // the operator is reading.
        group: metric.sensor === "ping" ? "latency" : group.group,
        lines: [],
      }
      spec.lines.push({
        metric: metric.name,
        series: metric.series || metric.display,
        display: metric.display,
      })
      specs.set(metric.sensor, spec)
    }
  }
  return { specs, metricToSensor }
}

function mergedSensors(
  points: Metric[],
  available: MetricGroup[]
): { sensors: Sensor[]; covered: Set<string> } {
  const { specs, metricToSensor } = mergedSpecs(available)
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
      // State rows arrive pre-rendered ("OK"/"Fail") because the gauge and
      // scalar families encode failure oppositely — trust the backend instead
      // of re-deriving it from the raw number here.
      const failed =
        /state/i.test(line.metric) &&
        (point.display_value ? point.display_value !== "OK" : point.value === 0)
      const lossy = line.metric === "icmp.loss_pct" && point.value >= 3
      if (failed || lossy) status = "down"
      const text =
        point.display_value ||
        formatWithUnit(point.value, unitFor(line.metric, line.display))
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
        unit: unitFor(latest[0].line.metric, latest[0].line.display),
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
function availabilitySensor(points: Metric[]): Sensor | null {
  const history = points
    .filter((point) => point.metric === "sysUpTime")
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  const latest = history[history.length - 1]
  if (latest) {
    const text = formatUptime(latest.value / 100)
    return {
      key: "sysUpTime",
      group: "availability",
      label: "Uptime",
      valueLines: [{ text }],
      spokenText: `Uptime ${text}`,
      series: [{ metric: "sysUpTime", seriesId: "" }],
      ts: latest.ts,
      spark: {
        values: history.slice(-40).map((point) => point.value / 100),
        unit: "s",
      },
    }
  }
  return pingSensor(points)
}

function pingSensor(points: Metric[]): Sensor | null {
  const icmp = points.filter((point) => point.metric === "icmp.up")
  if (!icmp.length) return null
  const sorted = [...icmp].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  const latest = sorted[sorted.length - 1]
  const up = latest.value === 1
  const text = up ? "Online" : "Offline"
  return {
    key: "icmp.up",
    group: "availability",
    label: "Reachability",
    valueLines: [{ text }],
    spokenText: text,
    series: [{ metric: "icmp.up", seriesId: "" }],
    ts: latest.ts,
    status: up ? "up" : "down",
    spark: { values: sorted.slice(-40).map((point) => point.value), unit: "" },
  }
}

function placeholderSensors(
  available: MetricGroup[],
  live: Sensor[],
  selected: Set<string>,
  interfaces: [string, string][],
  onuSearch: string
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

  if (!live.some((sensor) => sensor.group === "availability"))
    out.push(
      empty(
        "catalog|icmp.up",
        "availability",
        groupOf.has("sysUpTime") ? "Uptime" : "Reachability",
        [{ metric: groupOf.has("sysUpTime") ? "sysUpTime" : "icmp.up", seriesId: "" }]
      )
    )

  const octets = [...groupOf.keys()].filter((name) =>
    /^if(In|Out)Octets$/.test(name)
  )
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
  const { specs, metricToSensor } = mergedSpecs(available)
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
    const target = groupFor(metric, groupOf)
    if (!target || target === "interfaces" || target === "interface-health")
      continue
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

// Extra scalar/state sensors replace the old memory, ICMP, OLT and status
// cards. All use the same Sensor shape and therefore the same history dialog.
function extraSensors(
  points: Metric[],
  groupOf: Map<string, string>
): Sensor[] {
  const latest = new Map<string, Metric>()
  for (const point of points) {
    const key = `${point.metric}|${JSON.stringify(point.labels ?? {})}`
    const current = latest.get(key)
    if (!current || Date.parse(point.ts) > Date.parse(current.ts))
      latest.set(key, point)
  }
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

  const latencyNames: Record<string, string> = {
    "icmp.rtt_avg_ms": "Ping Latency",
    "icmp.rtt_min_ms": "Ping Minimum",
    "icmp.rtt_max_ms": "Ping Maximum",
    "icmp.rtt_stddev_ms": "Ping Jitter",
    "icmp.jitter_ms": "Jitter",
    "icmp.loss_pct": "Packet Loss",
  }
  for (const [metric, label] of Object.entries(latencyNames)) {
    const history = at(metric)
    const point = history[history.length - 1]
    if (!point) continue
    const unreachable = metric !== "icmp.loss_pct" && point.value === 0
    const unit = metric === "icmp.loss_pct" ? "%" : "ms"
    const value = unreachable ? 0 : point.value
    out.push({
      key: `extra|${metric}`,
      group: "latency",
      label,
      valueLines: [
        {
          text: unreachable
            ? "Tidak tersedia"
            : `${value.toFixed(value >= 10 ? 1 : 2)} ${unit}`,
        },
      ],
      spokenText: unreachable ? "Tidak tersedia" : `${value} ${unit}`,
      series: [{ metric, seriesId: "" }],
      ts: point.ts,
      status: metric === "icmp.loss_pct" && value >= 3 ? "down" : undefined,
      spark: { values: history.slice(-40).map((item) => item.value), unit },
    })
  }

  const volumes = new Map<string, { used?: Metric; total?: Metric }>()
  for (const point of points) {
    if (!isTotalBytes(point.metric) || point.labels?.name === undefined)
      continue
    const name = String(point.labels.name)
    const kind = point.metric.endsWith("TotalBytes") ? "total" : "used"
    const volume = volumes.get(name) ?? {}
    if (!volume[kind] || Date.parse(point.ts) > Date.parse(volume[kind]!.ts))
      volume[kind] = point
    volumes.set(name, volume)
  }
  for (const [name, volume] of volumes) {
    if (!volume.used || !volume.total) continue
    const used = volume.used
    const total = volume.total
    const pct = total.value > 0 ? (used.value / total.value) * 100 : 0
    out.push({
      key: `volume|${name}`,
      group: "memory",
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
      spark: sparkFor(
        makeChart(
          points.filter(
            (point) => point.labels?.name === name && isTotalBytes(point.metric)
          )
        ),
        "series_0"
      ),
    })
  }

  for (const point of points) {
    const isHealthState =
      /state/i.test(point.metric) && groupOf.get(point.metric) === "health"
    if (!isHealthState) continue
    const history = at(point.metric)
    if (point !== history[history.length - 1]) continue
    {
      const ok = point.value === 1
      out.push({
        key: `state|${point.metric}`,
        group: "health",
        label: point.display || point.metric,
        valueLines: [
          { text: point.display_value || (ok ? "Normal" : "Gangguan") },
        ],
        spokenText: ok ? "Normal" : "Gangguan",
        series: [{ metric: point.metric, seriesId: "" }],
        ts: point.ts,
        status: ok ? "up" : "down",
        spark: {
          values: history.slice(-40).map((item) => item.value),
          unit: "",
        },
      })
    }
  }

  const oltNames: Record<string, string> = {
    olt_cdata_total_onu: "Total ONU",
    olt_cdata_registered_onu: "Registered ONU",
    olt_cdata_online_onu: "Online ONU",
    olt_cdata_active_onu: "Active ONU",
    olt_cdata_onu_alarm: "ONU Alarms",
    olt_cdata_alarms_active: "Active Alarms",
    olt_cdata_cpu_pct: "CPU",
    olt_cdata_ram_pct: "RAM",
    olt_cdata_temp_c: "Temperature",
    olt_cdata_uptime_s: "Uptime",
  }
  for (const [metric, label] of Object.entries(oltNames)) {
    const history = at(metric)
    const point = history[history.length - 1]
    if (!point) continue
    let text = Intl.NumberFormat("id-ID").format(point.value)
    if (/pct$/.test(metric)) text = `${point.value.toFixed(1)}%`
    if (/temp_c$/.test(metric)) text = `${point.value.toFixed(1)} °C`
    if (/uptime_s$/.test(metric)) {
      const days = Math.floor(point.value / 86400)
      const hours = Math.floor((point.value % 86400) / 3600)
      text = days ? `${days} hari ${hours} jam` : `${hours} jam`
    }
    out.push({
      key: `olt|${metric}`,
      group: "olt",
      label,
      valueLines: [{ text }],
      spokenText: `${label} ${text}`,
      series: [{ metric, seriesId: "" }],
      ts: point.ts,
      status: /alarm/.test(metric) && point.value > 0 ? "down" : undefined,
      spark: { values: history.slice(-40).map((item) => item.value), unit: "" },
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
  interfaces: [string, string][] = []
): Sensor[] {
  const selected = new Set(selectedInterfaces)
  const query = onuSearch.trim().toLowerCase()
  // Merged metrics (board 1+2, PSU 1+2, ping family) are consumed by
  // mergedSensors below; drop them here so they never appear as their own row.
  const merged = mergedSensors(points, available)
  // Only the merged metrics leave the generic passes; `starved` still judges
  // the raw window, otherwise an ICMP-only device (all its rows just merged)
  // would look empty and sprout placeholder rows.
  const starved = !points.some((point) => !point.metric.startsWith("icmp."))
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
    const group = groupFor(point.metric, groupOf)
    if (!group) continue
    if (group === "interfaces" || group === "interface-health") {
      const ifIndex = point.labels?.ifIndex
      if (ifIndex === undefined || !selected.has(String(ifIndex))) continue
      const category =
        group === "interface-health"
          ? interfaceHealthCategory
          : categoryFor(point.metric)
      const key = `${String(ifIndex)}|${category}`
      const name =
        typeof point.labels?.name === "string" && point.labels.name
          ? point.labels.name
          : `Interface ${String(ifIndex)}`
      const bucket = interfaceBuckets.get(key) ?? {
        ifIndex: String(ifIndex),
        group,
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
    if (point.metric === "ifOperStatus") linkStatus.set(id, point.value === 1)
    // ifHighSpeed (converted to bps by the backend) wins over the 32-bit
    // ifSpeed, which saturates near 4.29 Gbps and misreports 10G+ links.
    else if (point.metric === "ifHighSpeed") {
      highSpeed.add(id)
      linkSpeed.set(id, point.value)
    } else if (point.metric === "ifSpeed") lowSpeed.set(id, point.value)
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
        makeChart(bucket.points),
        bucket.name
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

  const availability = availabilitySensor(points)
  const sensors: Sensor[] = availability ? [availability] : []
  for (const group of sensorGroupOrder) {
    if (group === "interfaces" || group === "interface-health") {
      sensors.push(...interfaceSensors.filter((sensor) => sensor.group === group))
      continue
    }
    const groupPoints = byGroup.get(group)
    if (!groupPoints) continue
    const chart = makeChart(groupPoints)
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
  sensors.push(...extraSensors(points, groupOf))
  if (starved)
    sensors.push(
      ...placeholderSensors(available, sensors, selected, interfaces, onuSearch)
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
        <label className="relative min-w-52 flex-1">
          <span className="sr-only">Cari sensor</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
          />
          <input
            className="h-10 w-full border border-border bg-card pr-3 pl-9 text-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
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
