"use client"

import { type Metric, type MetricGroup } from "@/lib/api"

import { defaultResolver, type Chart } from "./chart-types"
import { type MetricResolver } from "./views/resolver"
import { formatBytes, formatWithUnit, makeChart } from "./chart-utils"
import {
  categoryNames,
  categoryRank,
  groupFor,
  interfaceHealthCategory,
  sensorGroupOrder,
  type SensorAlarm,
  type SensorLine,
  type Sensor as SensorType,
} from "./sensor-types"

// A metric's display section, or null when it is never a sensor row on its own
// (hidden housekeeping, link state/speed folded into the traffic row). Scalar,
// state, capacity and volume metrics still get a catalog placeholder row, so
// this stays permissive; the trend-bucket loop filters by kind separately.

function parseAlarms(value: unknown): SensorAlarm[] | undefined {
  if (typeof value !== "string" || !value) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return undefined
    return parsed
      .map((item) => {
        const row = (item ?? {}) as Record<string, unknown>
        const name = typeof row.name === "string" ? row.name : ""
        const instance =
          typeof row.instance === "string" && row.instance
            ? row.instance
            : undefined
        const level =
          typeof row.level === "number" && Number.isFinite(row.level)
            ? row.level
            : undefined
        return { name, instance, level }
      })
      .filter((item) => item.name)
  } catch {
    return undefined
  }
}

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

type Tone = SensorType["valueLines"][number]["tone"]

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

function sparkFor(chart: Chart, key: string): SensorType["spark"] {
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
): SensorType | null {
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
): { sensors: SensorType[]; covered: Set<string> } {
  const { specs, metricToSensor } = mergedSpecs(available, resolver)
  const sensors: SensorType[] = []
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
    let status: SensorType["status"] | undefined
    let anyUpSeen = false
    let anyUpOk = false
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
      if (view.merge?.anyUp) {
        anyUpSeen = true
        if (!failed && !exceeded) anyUpOk = true
      } else if (failed || exceeded) status = "down"
      const text =
        point.display_value || formatWithUnit(point.value, view.unit ?? "")
      return { text: `${line.series} ${text}` }
    })
    if (anyUpSeen) status = anyUpOk ? "up" : "down"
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
export function availabilitySensor(
  points: Metric[],
  resolver: MetricResolver
): SensorType | null {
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
        values: history
          .slice(-40)
          .map((point) =>
            view.scale ? point.value * view.scale : point.value
          ),
        unit: view.unit ?? "s",
      },
    }
  }
  return pingSensor(points, resolver)
}

function pingSensor(
  points: Metric[],
  resolver: MetricResolver
): SensorType | null {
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
  live: SensorType[],
  selected: Set<string>,
  interfaces: [string, string][],
  onuSearch: string,
  resolver: MetricResolver
): SensorType[] {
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
  ): SensorType => ({
    key,
    group,
    label,
    valueLines: [{ text: "—" }],
    spokenText: "Tidak ada data",
    series,
    section,
    ts: "",
  })
  const out: SensorType[] = []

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
          resolver.resolve(pick).label ?? (uptime ? "Uptime" : "Reachability"),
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
    if (target === "redaman-pelanggan" && onuSearch.trim()) continue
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
export function extraSensors(
  points: Metric[],
  groupOf: Map<string, string>,
  resolver: MetricResolver
): SensorType[] {
  const histories = new Map<string, Metric[]>()
  for (const point of [...points].sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
  )) {
    const history = histories.get(point.metric) ?? []
    history.push(point)
    histories.set(point.metric, history)
  }
  const at = (metric: string) => histories.get(metric) ?? []
  const out: SensorType[] = []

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
              point.metric === used.metric &&
              String(point.labels?.name) === name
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
      point.display_value || formatScalar(point.value, view.format, unit)
    let status: SensorType["status"] | undefined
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
      alarms: parseAlarms(point.labels?.alarms),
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
): SensorType[] {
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
      // Per-port rows. Interface-health keeps its own category when the
      // template doesn't name one; MikroTik names power vs temperature so
      // optical RX/TX and SFP temperature split. The original group (not the
      // display section) decides this split.
      const rawGroup = groupOf.get(point.metric)
      const view = resolver.resolve(point.metric, rawGroup)
      const category =
        rawGroup === "interface-health"
          ? (view.category ?? interfaceHealthCategory)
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
    if (group === "redaman-pelanggan" && query) {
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
  for (const [id, speed] of lowSpeed)
    if (!highSpeed.has(id)) linkSpeed.set(id, speed)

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
        if (speed)
          sensor.valueLines.push({
            text: `${formatWithUnit(speed, "bps")} link`,
          })
      }
      return [sensor]
    })

  const availability = availabilitySensor(points, resolver)
  const sensors: SensorType[] = availability ? [availability] : []
  for (const group of sensorGroupOrder) {
    if (group === "interfaces" || group === "interface-health") {
      sensors.push(
        ...interfaceSensors.filter((sensor) => sensor.group === group)
      )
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
    const index = sensorGroupOrder.indexOf(
      group as (typeof sensorGroupOrder)[number]
    )
    return index === -1 ? sensorGroupOrder.length : index
  }
  return sensors.sort((a, b) => rank(a.group) - rank(b.group))
}
