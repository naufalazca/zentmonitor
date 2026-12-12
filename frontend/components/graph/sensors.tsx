import { type Metric, type MetricGroup } from "@/lib/api"

import { StatCard, statCardGrid } from "./card"
import {
  formatWithUnit,
  freshnessLabel,
  hiddenMetrics,
  isTotalBytes,
  makeChart,
  opticalMetrics,
  type Chart,
} from "./chart"

// One line of a sensor. Interfaces pair download+upload (and RX+TX power)
// into one sensor, exactly like a PRTG traffic sensor: one tile, one chart,
// two lines.
export type SensorLine = { metric: string; seriesId: string }

export type Sensor = {
  key: string
  group: string
  label: string
  // One formatted value per line, unit included ("↓ 13.2 Mbps"). Rendered
  // stacked so a two-line tile never wraps mid-unit. Download lines are green,
  // upload lines red — the same semantic pair the chart lines use.
  valueLines: { text: string; tone?: "download" | "upload" }[]
  // The same value in words, for the tile's accessible name.
  spokenText: string
  series: SensorLine[]
  // Interface name each series label repeats; stripped in the dialog legend.
  strip?: string
  // Interface name, when the sensor belongs to one. The board splits the
  // Interfaces group by this so every interface reads as its own block.
  section?: string
  ts: string
}

// Metrics that already have a dedicated card above the grid, or that the
// MikroTik poller stores twice (gauge table row + scalar OID for the same
// physical sensor). The scalar row carries the clearer label, so keep it.
const skipMetric = new Set([
  "ifSpeed",
  "ifHighSpeed",
  "ifOperStatus",
  "cpu-temperature",
  "fan1-speed",
  "fan2-speed",
])

function groupFor(metric: string, groupOf: Map<string, string>): string | null {
  if (opticalMetrics.has(metric)) return "interfaces"
  const group = groupOf.get(metric) ?? "other"
  if (group === "memory") return null
  if (group === "olt" && metric !== "olt_cdata_onu_rx_power_dbm") return null
  if (skipMetric.has(metric)) return null
  if (hiddenMetrics.has(metric) || isTotalBytes(metric)) return null
  // Every icmp.* value is already a system card or hidden housekeeping.
  if (metric.startsWith("icmp.")) return null
  if (/state/i.test(metric) || /sfp/i.test(metric)) return null
  return group
}

export const sensorGroupOrder = [
  "system",
  "cpu",
  "interfaces",
  "health",
  "olt",
  "other",
]

// Mirrors the interface chart split: unrelated scales never share a tile.
// Temperature is checked first because an optical module temperature is a
// temperature, not a power reading.
const categoryNames: Record<string, string> = {
  traffic: "Traffic",
  errors: "Errors",
  power: "Optical Power",
  temperature: "Temperature",
}
const categoryRank = ["traffic", "errors", "power", "temperature"]

function categoryFor(metric: string) {
  if (/temp/i.test(metric)) return "temperature"
  if (opticalMetrics.has(metric)) return "power"
  if (/error/i.test(metric)) return "errors"
  return "traffic"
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

// combinedSensor turns every line with a latest sample into one tile. Values
// are kept as separate lines ("↓ 13.2 Mbps" / "↑ 4.92 Mbps"): sharing the unit
// at the end wrapped "Mbps" onto its own row in a narrow tile.
function combinedSensor(
  key: string,
  group: string,
  label: string,
  chart: Chart,
  strip?: string
): Sensor | null {
  const section = group === "interfaces" ? strip : undefined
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
  }
}

// pingSensor is the one tile a down device still has: SNMP enrichment is gated
// on icmp.up=1 (poller/device.go), so an outage leaves only icmp.* rows. Without
// this tile the board goes empty during exactly the outage the operator wants to
// inspect, and there is nothing left to tap. PRTG ships a Ping sensor for the
// same reason. icmp.up is a real 0/1 state, so plotting it needs no interpretation.
function pingSensor(points: Metric[]): Sensor | null {
  const icmp = points.filter((point) => point.metric === "icmp.up")
  if (!icmp.length) return null
  const latest = icmp.reduce((a, b) => (Date.parse(b.ts) > Date.parse(a.ts) ? b : a))
  const up = latest.value === 1
  const text = up ? "Online" : "Offline"
  return {
    key: "icmp.up",
    group: "system",
    label: "Reachability",
    valueLines: [{ text }],
    spokenText: text,
    series: [{ metric: "icmp.up", seriesId: "" }],
    ts: latest.ts,
  }
}

// A down device writes only icmp.* (SNMP enrichment is gated behind the ping),
// so the live window cannot name its sensors and the board went blank exactly
// when its history was what the operator wanted to open. The catalog keeps every
// metric name the device ever reported, so a placeholder tile per catalog sensor
// keeps the path into the history charts alive during an outage.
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

  // Reachability is the one series every metric's history is anchored on (the
  // red down band comes from icmp.up), so it must be tappable even when the
  // poller stopped writing anything at all. Without it a fully silent device
  // leaves no tile that can show why the rest is empty.
  if (!live.some((sensor) => sensor.key === "icmp.up"))
    out.push(
      empty("catalog|icmp.up", "system", "Reachability", [
        { metric: "icmp.up", seriesId: "" },
      ])
    )

  // Interfaces: one Traffic tile per monitored interface whose octet counters
  // are still in the catalog. Power/temperature are per-SFP and the catalog has
  // no labels, so a placeholder for those would invent tiles for ports that
  // never had a module.
  const octets = [...groupOf.keys()].filter((name) =>
    /^if(In|Out)Octets$/.test(name)
  )
  // No configured interface list (legacy device) and no live points to derive
  // one from: fall back to one tile per octet metric, seriesId empty, which the
  // dialog treats as "every line of this metric".
  const ports: [string, string][] = interfaces.length
    ? interfaces
    : [["", ""]]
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

  const byGroup = new Map<string, string[]>()
  for (const [metric, group] of groupOf) {
    const target = groupFor(metric, groupOf)
    if (!target || target === "interfaces") continue
    if (target === "olt" && onuSearch.trim()) continue
    // A named gauge's seriesId is its name, so match on the metric prefix: any
    // live line of this metric already owns a tile.
    if ([...covered].some((line) => line.startsWith(`${metric}|`))) continue
    byGroup.set(target, [...(byGroup.get(target) ?? []), metric])
  }
  for (const group of sensorGroupOrder) {
    const metrics = byGroup.get(group)
    if (!metrics) continue
    for (const metric of metrics.sort())
      out.push(
        empty(
          `catalog|${metric}`,
          group,
          displayOf.get(metric) || metric,
          [{ metric, seriesId: "" }]
        )
      )
  }
  return out
}

// buildSensors follows the chart builders' grouping (see graph.tsx) but keeps
// only the last finite sample per series: the tile is "sekarang", history is
// fetched on demand. Interface points are bucketed per interface per category
// first, so download+upload share a tile. Everything is sorted, so polling
// cannot reshuffle the grid as series report at different times.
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
  const byGroup = new Map<string, Metric[]>()
  const interfaceBuckets = new Map<
    string,
    { ifIndex: string; category: string; name: string; points: Metric[] }
  >()
  for (const point of points) {
    const group = groupFor(point.metric, groupOf)
    if (!group) continue
    if (group === "interfaces") {
      const ifIndex = point.labels?.ifIndex
      if (ifIndex === undefined || !selected.has(String(ifIndex))) continue
      const category = categoryFor(point.metric)
      const key = `${String(ifIndex)}|${category}`
      const name =
        typeof point.labels?.name === "string" && point.labels.name
          ? point.labels.name
          : `Interface ${String(ifIndex)}`
      const bucket = interfaceBuckets.get(key) ?? {
        ifIndex: String(ifIndex),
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

  const interfaceSensors = [...interfaceBuckets.entries()]
    .sort(
      ([, a], [, b]) =>
        a.name.localeCompare(b.name, "id-ID") ||
        categoryRank.indexOf(a.category) - categoryRank.indexOf(b.category)
    )
    .flatMap(([key, bucket]) => {
      // An error counter that never left 0 across the whole window is a flat
      // line on the axis floor: it is a measurement, not an outage, but on a
      // board it reads exactly like a broken graph. Until the port has
      // actually errored there is nothing to show, so skip the tile.
      if (
        bucket.category === "errors" &&
        bucket.points.every((point) => !point.value)
      ) {
        return []
      }
      // The interface name moves to the section heading; the tile only has to
      // say which reading it is (Traffic / Errors / …).
      const sensor = combinedSensor(
        `interface|${key}`,
        "interfaces",
        categoryNames[bucket.category],
        makeChart(bucket.points),
        bucket.name
      )
      return sensor ? [sensor] : []
    })

  // Prepended, not appended: it is the tile that still exists when everything
  // else is gone, so it anchors the board during an outage.
  const ping = pingSensor(points)
  const sensors: Sensor[] = ping ? [ping] : []
  for (const group of sensorGroupOrder) {
    if (group === "interfaces") {
      sensors.push(...interfaceSensors)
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
        }
      })
      .sort((a, b) => a.label.localeCompare(b.label, "id-ID"))
    sensors.push(...groupSensors)
  }
  // Catalog-only tiles are only worth drawing when the live window has NOTHING
  // but icmp.*: that is the outage case. On a live device the catalog is
  // unbounded, so it still names metrics/config the poller stopped reporting —
  // rendering those would litter the board with permanent "—" tiles.
  const starved = !points.some((point) => !point.metric.startsWith("icmp."))
  if (starved)
    sensors.push(
      ...placeholderSensors(available, sensors, selected, interfaces, onuSearch)
    )
  return sensors
}

// SensorGrid is the PRTG-style board: one tappable tile per sensor, grouped by
// poll group. The whole tile is the hit target (overlay button), and the
// freshness hint spells out "Data lama" vs "Diperbarui" in words.
export function SensorGrid({
  sensors,
  labels,
  staleAfterMs,
  onSelect,
}: {
  sensors: Sensor[]
  labels: Map<string, string>
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  if (!sensors.length) return null

  const tile = (sensor: Sensor) => {
    // ts === "" marks a catalog placeholder: the device has this sensor, but it
    // reported nothing in the live window. Say so instead of "Diperbarui".
    const empty = !sensor.ts
    return (
      <StatCard
        className="transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-brutal-lg"
        hint={empty ? "Tidak ada data · buka untuk riwayat" : freshnessLabel(sensor.ts, staleAfterMs)}
        key={sensor.key}
        label={
          <span className={empty ? "truncate text-muted-foreground" : "truncate"}>
            {sensor.label}
          </span>
        }
        value={
          empty ? (
            <span className="text-muted-foreground">—</span>
          ) : sensor.valueLines.length > 1 ? (
            <span className="flex flex-col gap-0.5 text-xl">
              {sensor.valueLines.map((line) => (
                <span
                  className={
                    line.tone === "download"
                      ? "text-success"
                      : line.tone === "upload"
                        ? "text-destructive"
                        : undefined
                  }
                  key={line.text}
                >
                  {line.text}
                </span>
              ))}
            </span>
          ) : (
            sensor.valueLines[0].text
          )
        }
      >
        <button
          aria-label={`${sensor.section ? `${sensor.label} ${sensor.section}` : sensor.label}: ${sensor.spokenText}. Tampilkan grafik.`}
          className="absolute inset-0 cursor-pointer rounded-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onClick={() => onSelect(sensor)}
          type="button"
        />
      </StatCard>
    )
  }

  const groups = sensorGroupOrder.filter((group) =>
    sensors.some((sensor) => sensor.group === group)
  )
  // Interfaces split into one block per interface: a dozen links with the same
  // two readings each merged into one wall of tiles, so each link gets its own
  // heading and grid.
  const interfaceSections = new Map<string, Sensor[]>()
  for (const sensor of sensors) {
    if (sensor.group !== "interfaces") continue
    const name = sensor.section ?? "Interfaces"
    interfaceSections.set(name, [...(interfaceSections.get(name) ?? []), sensor])
  }
  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group}>
          <h2 className="text-sm font-semibold tracking-tight">
            {labels.get(group) ?? group}
          </h2>
          {group === "interfaces" ? (
            <div className="mt-3 space-y-5">
              {[...interfaceSections.entries()].map(([name, list]) => (
                <div key={name}>
                  <h3 className="font-mono text-xs font-medium text-muted-foreground">
                    {name}
                  </h3>
                  <div className={`mt-2 ${statCardGrid}`}>
                    {list.map(tile)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className={`mt-3 ${statCardGrid}`}>
              {sensors
                .filter((sensor) => sensor.group === group)
                .map(tile)}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
