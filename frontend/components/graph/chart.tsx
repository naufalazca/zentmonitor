"use client"

import { useMemo, useSyncExternalStore, useState } from "react"
import {
  CartesianGrid,
  Label,
  Line,
  LineChart,
  pattern,
  patterns,
  ReferenceArea,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { type Metric, type SeriesStat } from "@/lib/api"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./card"
import { seriesColor } from "./series-color"
import { createMetricResolver, type MetricResolver } from "./views/resolver"

// Presentation rules live in the MetricView templates (./views). A caller that
// has a device context passes its own resolver; everything else falls back to
// the generic template set. No metric name is special-cased below.
export const defaultResolver = createMetricResolver()

// Housekeeping metrics hidden from every board. Derived from the templates so
// "hidden" is one concept, not a second list to keep in sync.
export const hiddenMetrics = createMetricResolver().hidden

export type Chart = { data: Record<string, number>[]; series: Series[] }
type Axis = "rate" | "count"
type Series = {
  key: string
  // seriesId mirrors the backend's series identity (ifIndex / pon_id·onu_id /
  // label set) so min/avg/max from /api/metrics can be matched to this line.
  seriesId: string
  metric: string
  label: string
  axis: Axis
  unit: string
  // Value transform from the template, carried on the series so the stats row
  // and peak callout can undo it without re-resolving by metric name.
  invert?: boolean
  scale?: number
  // Traffic direction from the template (download/upload color cue).
  direction?: "down" | "up"
}
// stats is optional per chart so a single grid can mix devices whose series ids
// would otherwise collide when matched against one shared stats array.
// subtitle names the owning device so a merged multi-device grid still says
// which device a chart belongs to.
export type ChartSpec = {
  name: string
  chart: Chart
  stats?: SeriesStat[]
  subtitle?: string
  // Spans where the device answered no ping, in epoch ms. A missing sample is
  // NOT a zero: plotted as 0 the gap reads as "idle link", and for an inverted
  // dBm series (0 plotted at the top) a dead SFP would read as a perfect
  // signal. The line stops at the gap and the band names the outage instead.
  down?: DownSpan[]
}

export type DownSpan = { from: number; to: number }

// Outage bands are hatched diagonal ink over a weak red wash, not a flat tint:
// the texture reads as "struck out" instead of another translucent data layer,
// and unlike a solid wash it still reads on the card's muted header band.
const outageFill = {
  color: "color-mix(in oklab, var(--destructive) 12%, transparent)",
  definition: pattern({
    ...patterns.diagonal,
    color: "var(--destructive)",
    opacity: 0.35,
  }),
}

export type { MetricResolver }
// Axis type is data, so it speaks the same compact mono as the stat tiles.
const tickStyle = {
  fill: "var(--muted-foreground)",
  fontFamily: "var(--font-mono)",
  fontSize: 10,
}

// Fallback label when a raw row carries no `display`. The template owns it
// (generic.ts), so "Download"/"Upload" no longer lives in a second map.
function displayName(metric: Metric) {
  return (
    metric.display ||
    defaultResolver.resolve(metric.metric, undefined, metric.display).label ||
    metric.metric
  )
}
export { displayName }

function seriesName(metric: Metric) {
  const labels = metric.labels ?? {}
  if (labels.onu_name !== undefined) {
    return [labels.pon_id, labels.onu_name]
      .filter((part) => part !== undefined && part !== "")
      .map(String)
      .join(" · ")
  }
  const name =
    typeof labels.name === "string"
      ? labels.name
      : labels.pon_id !== undefined
        ? `PON ${String(labels.pon_id)}`
        : labels.ifIndex !== undefined
          ? `Interface ${String(labels.ifIndex)}`
          : ""
  return name ? `${displayName(metric)} · ${name}` : displayName(metric)
}

function ratePoints(metrics: Metric[], resolver: MetricResolver) {
  const bySeries = new Map<string, Metric[]>()
  for (const point of metrics) {
    const id = String(point.labels?.ifIndex ?? "")
    const key = `${point.metric}|${id}`
    const series = bySeries.get(key)
    if (series) series.push(point)
    else bySeries.set(key, [point])
  }
  return [...bySeries.values()].flatMap((series) => {
    const sorted = [...series].sort(
      (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
    )
    // Octets arrive already converted to bps; only templates flagged `counter`
    // (error counters) are diffed here.
    if (!sorted.length || !resolver.resolve(sorted[0].metric).counter)
      return sorted
    return sorted.map((point, index) => {
      if (index === 0) return { ...point, value: 0 }
      const seconds =
        (Date.parse(point.ts) - Date.parse(sorted[index - 1].ts)) / 1000
      const delta =
        point.value >= sorted[index - 1].value
          ? point.value - sorted[index - 1].value
          : point.value
      return { ...point, value: seconds > 0 ? delta / seconds : 0 }
    })
  })
}

export function makeChart(
  metrics: Metric[],
  resolver: MetricResolver = defaultResolver
): Chart {
  const keys = new Map<string, Series>()
  const data = new Map<number, Record<string, number>>()
  for (const point of ratePoints(metrics, resolver).sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
  )) {
    const view = resolver.resolve(point.metric, undefined, point.display)
    const labels = point.labels ?? {}
    const identity =
      labels.ifIndex !== undefined
        ? String(labels.ifIndex)
        : labels.pon_id !== undefined
          ? `${String(labels.pon_id)}|${String(labels.onu_id ?? "")}|${point.metric}`
          : JSON.stringify(labels)
    const key = `${point.metric}|${identity}`
    // seriesId must match backend seriesIdentityExpr so min/avg/max line up:
    // ifIndex, then pon_id|onu_id|metric, then a named gauge's name.
    const seriesId =
      labels.ifIndex !== undefined
        ? String(labels.ifIndex)
        : labels.pon_id !== undefined
          ? `${String(labels.pon_id)}|${String(labels.onu_id ?? "")}|${point.metric}`
          : typeof labels.name === "string"
            ? labels.name
            : ""
    let series = keys.get(key)
    if (!series) {
      series = {
        key: `series_${keys.size}`,
        seriesId,
        metric: point.metric,
        label: seriesName(point),
        axis: view.axis ?? "rate",
        unit: view.unit ?? "",
        invert: view.invert,
        scale: view.scale,
        direction: view.direction,
      }
      keys.set(key, series)
    } else {
      // The label may improve over time (older rows stored the ONU model name,
      // newer ones the description). Keep the newest non-empty label and treat
      // both as one series so stale duplicates never linger in the legend.
      series.label = seriesName(point)
    }
    const timestamp = Date.parse(point.ts)
    let row = data.get(timestamp)
    if (!row) {
      row = { timestamp }
      data.set(timestamp, row)
    }
    // Template flags own the value transform: sysUpTime TimeTicks → seconds
    // (scale), dBm plotted inverted from a 0 baseline.
    const value = view.scale ? point.value * view.scale : point.value
    row[series.key] = view.invert ? -value : value
  }
  return { data: [...data.values()], series: [...keys.values()] }
}

// downSpans turns icmp.up=0 samples into spans. Only the state series is used:
// every other metric simply has no row while the device is down (the poller
// gates SNMP on a successful ping), so a gap alone cannot prove an outage — a
// slow poll or a dropped SNMP packet looks identical. icmp.up is written on
// every round whether or not the host answers, so it is the only honest source.
export function downSpans(points: Metric[], until?: number): DownSpan[] {
  const samples = points
    .filter((point) => point.metric === "icmp.up")
    .map((point) => ({ ts: Date.parse(point.ts), down: point.value === 0 }))
    .filter((sample) => Number.isFinite(sample.ts))
    .sort((a, b) => a.ts - b.ts)
  // A still-ongoing outage has no "next sample came back up". Extend it to the
  // end of the queried range, otherwise the band collapses to a zero-width tick
  // at exactly the moment the operator is looking at.
  const rangeEnd = samples.reduce(
    (max, sample) => (sample.ts > max ? sample.ts : max),
    until !== undefined && Number.isFinite(until)
      ? until
      : samples.length
        ? samples[samples.length - 1].ts
        : 0
  )
  const spans: DownSpan[] = []
  for (let i = 0; i < samples.length; i++) {
    if (!samples[i].down) continue
    // Extend to the next sample that came back up, so the band covers the
    // whole interval rather than collapsing to a zero-width tick.
    const next = samples[i + 1]?.ts ?? rangeEnd
    const last = spans[spans.length - 1]
    if (last && samples[i].ts <= last.to) last.to = Math.max(last.to, next)
    else spans.push({ from: samples[i].ts, to: next })
  }
  return spans
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(value)
}

export function formatDateTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(value)
}

// A sample older than the freshness window is reported as stale instead of
// being passed off as the device's current state.
export function freshnessLabel(ts: string | undefined, staleAfterMs: number) {
  if (!ts) return null
  const time = Date.parse(ts)
  if (!Number.isFinite(time)) return null
  const stale = Date.now() - time > staleAfterMs
  return `${stale ? "Data lama · " : "Diperbarui "}${formatDateTime(time)}`
}

// Tooltip wants a fully unambiguous label: date, 24-hour clock, and the zone.
// Pin both to the monitoring locale (WIB, GMT+7) instead of the browser's, so a
// reader in another zone still sees the time the device actually recorded.
const tooltipDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Jakarta",
})

function formatTooltipTime(value: number) {
  return `${tooltipDate.format(value)} (GMT+7)`
}

function formatValue(value: number, unit = "") {
  // rpm is a plain count — "5 k rpm" reads wrong, so keep the integer whole.
  if (unit === "rpm") return `${Math.round(value).toLocaleString("en-US")}`
  // Seconds are a clock reading, not a magnitude: "560 M s" is meaningless.
  // Days+hours is what an operator reads off sysUpTime.
  if (unit === "s") {
    const total = Math.max(0, Math.round(value))
    const days = Math.floor(total / 86400)
    const hours = Math.floor((total % 86400) / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    if (days) return `${days} hari ${hours} jam`
    if (hours) return `${hours} jam ${minutes} mnt`
    return `${minutes} mnt`
  }
  const units = ["", "k", "M", "G", "T"]
  let scaled = Math.abs(value)
  let idx = 0
  while (scaled >= 1000 && idx < units.length - 1) {
    scaled /= 1000
    idx++
  }
  const text = scaled
    .toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
  return `${value < 0 ? "-" : ""}${text} ${units[idx]}`.trim()
}

export function formatBytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let scaled = Math.abs(value)
  let unit = 0
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024
    unit++
  }
  const text = scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)
  return `${value < 0 ? "-" : ""}${text} ${units[unit]}`
}

// groupBy buckets points under a caller-chosen key; returning null drops the
// point. Keeps every group component's shaping logic to a one-liner.
export function groupBy(
  points: Metric[],
  key: (point: Metric) => string | null
) {
  const grouped = new Map<string, Metric[]>()
  for (const point of points) {
    const k = key(point)
    if (k === null) continue
    grouped.set(k, [...(grouped.get(k) ?? []), point])
  }
  return grouped
}

// The one chart builder. The template decides what is a line (kind trend),
// what a line is called (merge label / display) and which series share a plot
// (merge id), so a new vendor only needs a template entry — not a new
// *_graph.tsx file. Interface points are split further: one plot per interface
// (ifIndex) and per template category, because unrelated scales (traffic bps,
// optical dBm, module °C) never belong on one axis.
const categoryOrder = ["traffic", "power", "temperature", "errors"]
const categoryLabels: Record<string, string> = {
  traffic: "Traffic",
  power: "Optical Power",
  temperature: "Temperature",
  errors: "Errors",
}

export function buildChartSpecs(
  points: Metric[],
  group?: string,
  resolver: MetricResolver = defaultResolver,
  opts: { interfaces?: string[] } = {}
): ChartSpec[] {
  const byInterface = new Map<string, Metric[]>()
  const rest: Metric[] = []
  for (const point of points) {
    if (resolver.hidden.has(point.metric)) continue
    const view = resolver.resolve(point.metric, group)
    if (view.kind === "link" || view.kind === "hidden") continue
    const ifIndex = point.labels?.ifIndex
    const isInterface = view.seriesKey === "ifIndex" && ifIndex !== undefined
    if (isInterface) {
      if (opts.interfaces?.length && !opts.interfaces.includes(String(ifIndex)))
        continue
      const id = String(ifIndex)
      const bucket = byInterface.get(id)
      if (bucket) bucket.push(point)
      else byInterface.set(id, [point])
    } else rest.push(point)
  }

  const out: ChartSpec[] = []
  const ids = [...byInterface.keys()].sort((a, b) => Number(a) - Number(b))
  for (const id of ids) {
    const ifPoints = byInterface.get(id)!
    const name = ifPoints.find(
      (point) => typeof point.labels?.name === "string"
    )?.labels?.name
    const label = typeof name === "string" && name ? name : `Interface ${id}`
    const byCategory = new Map<string, Metric[]>()
    for (const point of ifPoints) {
      const category = resolver.resolve(point.metric, group).category ?? "traffic"
      const bucket = byCategory.get(category)
      if (bucket) bucket.push(point)
      else byCategory.set(category, [point])
    }
    for (const category of categoryOrder) {
      const categoryPoints = byCategory.get(category)?.filter((point) => {
        const view = resolver.resolve(point.metric, group)
        return view.kind === "trend" && !view.card
      })
      if (!categoryPoints?.length) continue
      const chart = makeChart(categoryPoints, resolver)
      // The card title already names the interface, so strip the " · <label>"
      // suffix from each legend entry.
      for (const series of chart.series)
        series.label = series.label.replace(` · ${label}`, "")
      out.push({
        name: `${label} · ${categoryLabels[category] ?? category}`,
        chart,
      })
    }
  }

  const grouped = groupBy(rest, (point) => {
    const view = resolver.resolve(point.metric, group)
    if (view.kind !== "trend" || view.card) return null
    return view.merge?.id ?? point.metric
  })
  const names: Record<string, string> = {}
  for (const [key, values] of grouped) {
    const view = resolver.resolve(values[0].metric, group)
    names[key] = view.merge?.label ?? displayName(values[0])
  }
  out.push(...toCharts(grouped, names, [], resolver))
  return out
}

// toCharts turns a key→points map into ordered chart specs. Keys not in `names`
// fall back to the group label or the last resort name.
export function toCharts(
  grouped: Map<string, Metric[]>,
  names: Record<string, string>,
  order: string[] = [],
  resolver: MetricResolver = defaultResolver
) {
  const rank = (k: string) => {
    const i = order.indexOf(k)
    return i === -1 ? order.length : i
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, values]) => ({
      name: names[key] ?? (values[0] ? displayName(values[0]) : key),
      chart: makeChart(values, resolver),
    }))
}

function isFinePointer() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches
}

function subscribePointerChange(onChange: () => void) {
  const query = window.matchMedia("(hover: hover) and (pointer: fine)")
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

// Format a value for the unit on its own series, so a traffic+error chart shows
// bps and /s per row instead of forcing one group-wide format.
export function formatWithUnit(value: number, unit: string) {
  // dBm series are plotted inverted (see makeChart) so they rise from a 0
  // baseline; flip back to the real negative dBm for the tooltip.
  if (unit === "dBm") return `${(-value).toFixed(2)} dBm`
  if (unit === "°C") return `${value.toFixed(1)} °C`
  if (unit === "rpm") return `${formatValue(value, "rpm")} rpm`
  if (unit === "%") return `${formatValue(value)}%`
  if (unit === "ms") return `${formatValue(value)} ms`
  if (unit === "/s") return `${formatValue(value)}/s`
  if (unit === "bps") return `${formatValue(value)}bps`
  // Pass the unit through: "s" (uptime) must not be k/M/G-scaled.
  return formatValue(value, unit)
}

// Tooltip that says so when the hovered timestamp has no samples (a gap), and
// otherwise lists the visible series values.
function ChartTooltip({
  units,
  formatLabel,
  active,
  payload,
  label,
}: {
  units: Record<string, string>
  formatLabel: (value: number) => string
  active?: boolean
  payload?: readonly {
    name?: string
    value?: number
    color?: string
    dataKey?: string | number
  }[]
  label?: number | string
}) {
  if (!active) return null
  const rows = (payload ?? []).filter(
    (item) =>
      item.value !== null &&
      item.value !== undefined &&
      Number.isFinite(Number(item.value)) &&
      !String(item.dataKey ?? "").startsWith("__gap")
  )
  return (
    <div
      className="border-2 border-border bg-popover px-2.5 py-2 font-mono text-xs text-popover-foreground shadow-brutal"
      style={{
        maxWidth: "min(280px, calc(100vw - 48px))",
        overflowWrap: "anywhere",
      }}
    >
      <p className="mb-1 border-b-2 border-border pb-1 font-bold text-muted-foreground">
        {formatLabel(Number(label))}
      </p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">Data tidak tersedia</p>
      ) : (
        rows.map((item, index) => (
          <div
            className="flex items-center justify-between gap-3 py-0.5"
            key={String(item.dataKey ?? index)}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 border border-border"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate">{item.name}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              {formatWithUnit(
                Number(item.value),
                units[String(item.dataKey ?? "")] ?? ""
              )}
            </span>
          </div>
        ))
      )}
    </div>
  )
}

// The legend swatch is a piece of the line itself: square caps, ink outline.
function SeriesSwatch({ color, muted }: { color: string; muted: boolean }) {
  return (
    <svg aria-hidden="true" className="h-2 w-5 shrink-0" viewBox="0 0 20 8">
      <rect
        fill={muted ? "var(--muted-foreground)" : color}
        height="6"
        stroke="var(--ink)"
        strokeWidth="2"
        width="18"
        x="1"
        y="1"
      />
    </svg>
  )
}

// peakAnchor keeps the "Max" callout inside the plot: text near the right edge
// anchors end, near the left edge anchors start, otherwise centered. Combined
// with the taller top margin, the label no longer overflows the chart frame.
function peakAnchor(
  first: number | undefined,
  last: number | undefined,
  timestamp: number
): "start" | "end" | "middle" {
  if (first === undefined || last === undefined || last === first) return "middle"
  const pos = (timestamp - first) / (last - first)
  if (pos > 0.85) return "end"
  if (pos < 0.15) return "start"
  return "middle"
}

function ChartCard({
  name,
  subtitle,
  chart,
  stats,
  hover,
  down,
}: {
  name: string
  subtitle?: string
  chart: Chart
  stats?: SeriesStat[]
  hover: boolean
  down?: DownSpan[]
}) {
  // Lines for related metrics sit almost on top of each other, so let anyone
  // tab or tap a legend entry to hide the rest and read one series at a time.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())

  const toggle = (key: string) => {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Spans longer than a day need the date on the axis; the time-only label
  // made a 30d chart look like a single day.
  const first = chart.data[0]?.timestamp
  const last = chart.data[chart.data.length - 1]?.timestamp
  const longSpan =
    first !== undefined &&
    last !== undefined &&
    last - first > 24 * 60 * 60 * 1000
  const formatTick = longSpan ? formatDateTime : formatTime
  const hasData = chart.data.some((row) =>
    chart.series.some((series) => Number.isFinite(row[series.key]))
  )
  // Every sample in the range is an outage: say so instead of "Tidak ada data",
  // which reads as "this metric was never collected". chart.data still holds the
  // icmp.up timestamps even though that series is filtered out of `keep`, so
  // `first`/`last` are the observed range and one span must cover all of it.
  const fullyDown =
    !hasData &&
    down !== undefined &&
    down.length > 0 &&
    first !== undefined &&
    last !== undefined &&
    down[0].from <= first &&
    down[down.length - 1].to >= last
  const rateUnit =
    chart.series.find((series) => series.axis === "rate" && series.unit)
      ?.unit ?? ""
  // Uptime ticks are seconds since boot; on an axis only days/hours fit.
  const tickValue = (value: number) => {
    if (rateUnit !== "s") return formatValue(value, rateUnit)
    const hours = Math.round(value / 3600)
    if (hours >= 24) {
      const days = Math.floor(hours / 24)
      const rest = hours % 24
      return rest ? `${days}d ${rest}j` : `${days}d`
    }
    return `${hours}j`
  }
  const hasCount = chart.series.some((series) => series.axis === "count")
  const units = Object.fromEntries(
    chart.series.map((series) => [series.key, series.unit])
  )
  // Axis units live in the legend footer, not on the axes: a rotated label at
  // the plot edge was clipped or shrunk below legibility. One entry per unit,
  // so a traffic+error chart reads "bps · /s".
  const unitList = [...new Set(chart.series.map((series) => series.unit))].filter(
    // Uptime reads as "64 hari 4 jam" on its own; a "Satuan s" pill above it
    // only says the number is huge.
    (unit) => Boolean(unit) && unit !== "s"
  )

  // Highest visible sample, so the chart can pin a PRTG-style "Max" callout on
  // the peak instead of leaving the reader to eyeball it.
  const peak = useMemo(() => {
    let best: {
      key: string
      axis: Axis
      unit: string
      timestamp: number
      value: number
    } | null = null
    for (const row of chart.data) {
      for (const series of chart.series) {
        if (hidden.has(series.key)) continue
        const value = row[series.key]
        if (!Number.isFinite(value)) continue
        if (!best || value > best.value)
          best = {
            key: series.key,
            axis: series.axis,
            unit: series.unit,
            timestamp: Number(row.timestamp),
            value,
          }
      }
    }
    return best
  }, [chart, hidden])

  // Per-series min/avg/max come straight from the backend aggregate, matched to
  // each plotted line by seriesId. Only visible series show, so the row tracks
  // the legend toggles. The template's transform is undone the same way
  // makeChart applied it, so the stats row reads in real-world units.
  const visibleStats = useMemo(() => {
    if (!stats?.length) return []
    const byId = new Map<string, SeriesStat>()
    for (const stat of stats) byId.set(`${stat.metric}|${stat.series_id}`, stat)
    return chart.series
      .filter((series) => !hidden.has(series.key))
      .map((series) => {
        const stat = byId.get(`${series.metric}|${series.seriesId}`)
        if (!stat) return null
        const transform = (value: number) => {
          const scaled = series.scale ? value * series.scale : value
          return series.invert ? -scaled : scaled
        }
        return {
          key: series.key,
          metric: series.metric,
          label: series.label,
          unit: series.unit,
          direction: series.direction,
          min: transform(stat.min),
          avg: transform(stat.avg),
          max: transform(stat.max),
        }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  }, [stats, chart, hidden])

  // A missing sample span is an outage, not a trend. Insert a null row at each
  // hole's midpoint so the line simply stops at the gap edges instead of
  // drawing one long diagonal across it that looks like real traffic.
  const data = useMemo(() => {
    const rows = chart.data
      .map((row) => ({ ...row }))
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
    const steps = rows
      .slice(1)
      .map((row, i) => Number(row.timestamp) - Number(rows[i].timestamp))
      .filter((step) => Number.isFinite(step) && step > 0)
      .sort((a, b) => a - b)
    const median = steps[Math.floor(steps.length / 2)] ?? 0
    const gapLimit = Math.max(median * 3, 60_000)
    const inserts = new Map<number, Record<string, number>>()
    for (const series of chart.series) {
      let lastIdx = -1
      for (let i = 0; i < rows.length; i++) {
        if (!Number.isFinite(rows[i][series.key])) continue
        if (lastIdx >= 0) {
          const from = Number(rows[lastIdx].timestamp)
          const to = Number(rows[i].timestamp)
          if (to - from > gapLimit) {
            const mid = (from + to) / 2
            if (!inserts.has(mid)) inserts.set(mid, { timestamp: mid })
          }
        }
        lastIdx = i
      }
    }
    return rows
      .concat([...inserts.values()])
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
  }, [chart])

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle title={name}>{name}</CardTitle>
        <CardDescription>
          {subtitle ? `${subtitle} · ` : ""}
          {chart.series.length - hidden.size} Data Ditampilkan
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="p-2 sm:p-4">
          {/* Phones get a pan instead of a squeeze: 260px tall is fine, but at
              ~330px wide the axis labels and a 12-interface series set collapse
              into noise. Below sm the plot keeps a readable minimum width and
              the wrapper scrolls sideways; it never affects tablet/desktop. */}
          <div className="-mx-2 overflow-x-auto px-2 sm:mx-0 sm:px-0">
          <div className="h-[260px] w-full min-w-[520px] sm:h-[320px] sm:min-w-0">
            {!hasData ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
                <svg
                  aria-hidden="true"
                  className="h-8 w-24"
                  viewBox="0 0 96 32"
                >
                  <line
                    stroke="var(--destructive)"
                    strokeDasharray="4 4"
                    strokeLinecap="round"
                    strokeWidth={2}
                    x1="2"
                    x2="94"
                    y1="16"
                    y2="16"
                  />
                  <rect
                    fill="var(--destructive)"
                    height="8"
                    stroke="var(--ink)"
                    strokeWidth="2"
                    width="8"
                    x="44"
                    y="12"
                  />
                </svg>
                {fullyDown ? (
                  <>
                    Perangkat down sepanjang rentang ini
                    <span className="text-xs">
                      Tidak ada sampel yang dikirim — nilai 0 tidak digambar
                      karena akan terbaca sebagai link idle.
                    </span>
                  </>
                ) : (
                  "Tidak ada data"
                )}
              </div>
            ) : (
              <ResponsiveContainer height="100%" width="100%">
                <LineChart
                  data={data}
                  margin={{ top: 34, right: 16, left: 0, bottom: 4 }}
                >
                  {/* Paper grid: dashed ink instead of a smooth hairline, so
                      the plot reads as graph paper under flat neon lines. */}
                  <CartesianGrid
                    stroke="var(--ink)"
                    strokeDasharray="3 6"
                    strokeOpacity={0.16}
                    vertical
                  />
                  {/* Outage bands sit under the lines: a shaded span reads as
                      "device did not answer" at a glance, where a zero line
                      would read as real traffic. Top of the plot so the band
                      never hides a series behind it. */}
                  {down?.map((span) => (
                    <ReferenceArea
                      fill={outageFill}
                      ifOverflow="hidden"
                      key={`down-${span.from}`}
                      stroke="var(--destructive)"
                      strokeOpacity={0.4}
                      x1={span.from}
                      x2={span.to}
                      yAxisId="rate"
                    />
                  ))}
                  <XAxis
                    axisLine={{ stroke: "var(--ink)", strokeWidth: 2 }}
                    dataKey="timestamp"
                    domain={["dataMin", "dataMax"]}
                    minTickGap={24}
                    tick={tickStyle}
                    tickFormatter={formatTick}
                    tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.5 }}
                    tickSize={4}
                    type="number"
                  />
                  <YAxis
                    axisLine={{ stroke: "var(--ink)", strokeWidth: 2 }}
                    domain={[0, "auto"]}
                    tick={tickStyle}
                    tickCount={5}
                    tickFormatter={(value) =>
                      rateUnit === "dBm"
                        ? formatValue(-Number(value))
                        : tickValue(Number(value))
                    }
                    tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.5 }}
                    tickSize={4}
                    width={56}
                    yAxisId="rate"
                  />
                  {hasCount && (
                    <YAxis
                      axisLine={{ stroke: "var(--ink)", strokeWidth: 2 }}
                      domain={[0, "auto"]}
                      orientation="right"
                      tick={tickStyle}
                      tickCount={5}
                      tickFormatter={(value) =>
                        formatValue(Number(value), rateUnit)
                      }
                      tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.5 }}
                      tickSize={4}
                      width={48}
                      yAxisId="count"
                    />
                  )}
                  <Tooltip
                    content={
                      <ChartTooltip
                        formatLabel={formatTooltipTime}
                        units={units}
                      />
                    }
                    cursor={{
                      stroke: "var(--ink)",
                      strokeDasharray: "4 4",
                      strokeWidth: 2,
                    }}
                    filterNull={false}
                    isAnimationActive={false}
                    shared
                    trigger={hover ? "hover" : "click"}
                    wrapperStyle={{ outline: "none", zIndex: 20 }}
                  />
                  {chart.series.map((series, index) => {
                    const color = seriesColor(series.metric, series.direction)
                    return (
                      <Line
                        // A square handle with an ink outline, the same shape
                        // language as the checkbox and status pills.
                        activeDot={{
                          fill: color,
                          r: 5,
                          stroke: "var(--ink)",
                          strokeWidth: 2,
                          symbol: "square",
                        }}
                        // Entrance: staggered 45ms per series (capped) with the
                        // same decelerate curve as the bar-grow token, so every
                        // chart in the grid shares one motion rhythm. Leaving
                        // isAnimationActive unset keeps recharts' "auto" mode,
                        // which disables the animation under reduced motion.
                        animationBegin={Math.min(index * 45, 360)}
                        animationDuration={900}
                        animationEasing="cubic-bezier(0.16,1,0.3,1)"
                        connectNulls={false}
                        dataKey={series.key}
                        dot={false}
                        hide={hidden.has(series.key)}
                        key={series.key}
                        name={series.label}
                        stroke={color}
                        strokeLinecap="square"
                        strokeLinejoin="miter"
                        strokeWidth={3}
                        type="linear"
                        yAxisId={series.axis}
                      />
                    )
                  })}
                  {peak && !hidden.has(peak.key) && (
                    <ReferenceDot
                      fill="var(--primary)"
                      ifOverflow="extendDomain"
                      r={4}
                      // Peak marker in the ink frame language: flat primary
                      // square, heavy ink outline, no soft halo.
                      shape={(props) => (
                        <rect
                          fill="var(--primary)"
                          height={8}
                          stroke="var(--ink)"
                          strokeWidth={2}
                          width={8}
                          x={(props.cx ?? 0) - 4}
                          y={(props.cy ?? 0) - 4}
                        />
                      )}
                      x={peak.timestamp}
                      y={peak.value}
                      yAxisId={peak.axis}
                    >
                      <Label
                        // The callout is a sticker: mono, bold, on a solid
                        // primary chip so it reads over grid and lines alike.
                        background={{
                          fill: "var(--primary)",
                          padding: { x: 4, y: 2 },
                          stroke: "var(--ink)",
                          strokeWidth: 1,
                        }}
                        offset={16}
                        position="top"
                        style={{
                          fill: "var(--primary-foreground)",
                          fontFamily: "var(--font-mono)",
                          fontSize: 10,
                          fontWeight: 700,
                          textAnchor: peakAnchor(first, last, peak.timestamp),
                        }}
                        value={`Max ${
                          peak.unit === "dBm"
                            ? `${(-peak.value).toFixed(2)} dBm`
                            : formatWithUnit(peak.value, peak.unit)
                        }`}
                      />
                    </ReferenceDot>
                  )}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
          </div>
        </div>
        {(chart.series.length > 1 ||
          visibleStats.length > 0 ||
          unitList.length > 0) && (
          <div className="border-t-2 border-border bg-muted/50 px-3 py-2.5 sm:px-4">
            {unitList.length > 0 && (
              <p className="mb-2 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                <span className="inline-flex min-h-6 items-center border-2 border-border bg-primary px-2 font-bold text-primary-foreground">
                  Satuan
                </span>
                <span className="font-semibold">{unitList.join(" · ")}</span>
              </p>
            )}
            {chart.series.length > 1 && (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {chart.series.map((series) => {
                const color = seriesColor(series.metric, series.direction)
                const off = hidden.has(series.key)
                return (
                  <button
                    aria-pressed={!off}
                    className={`inline-flex min-h-8 max-w-full items-center gap-1.5 px-1 font-mono text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${off ? "text-muted-foreground hover:bg-muted" : "font-semibold hover:bg-muted"}`}
                    key={series.key}
                    onClick={() => toggle(series.key)}
                    title={series.label}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-4 shrink-0 place-items-center border-2 ${off ? "border-border bg-background" : "border-border bg-primary text-primary-foreground"}`}
                    >
                      {!off && (
                        <svg className="size-3" viewBox="0 0 16 16" fill="none">
                          <path
                            d="M3.5 8.5l3 3 6-7"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2.5}
                          />
                        </svg>
                      )}
                    </span>
                    <SeriesSwatch color={color} muted={off} />
                    <span className={`truncate ${off ? "line-through" : ""}`}>
                      {series.label}
                    </span>
                  </button>
                )
              })}
            </div>
            )}
            {visibleStats.length > 0 && (
              <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-4 border-t-2 border-border pt-2 text-xs">
                <div className="contents">
                  <span aria-hidden="true" />
                  <span className="text-right font-medium text-muted-foreground">
                    Min
                  </span>
                  <span className="text-right font-medium text-muted-foreground">
                    Avg
                  </span>
                  <span className="text-right font-medium text-muted-foreground">
                    Max
                  </span>
                </div>
                {visibleStats.map((stat) => (
                  <div className="contents" key={stat.key}>
                    <dt className="flex min-w-0 items-center gap-2 py-0.5">
                      <SeriesSwatch
                        color={seriesColor(stat.metric, stat.direction)}
                        muted={false}
                      />
                      <span className="truncate text-muted-foreground">
                        {stat.label}
                      </span>
                    </dt>
                    <dd className="text-right tabular-nums">
                      {formatWithUnit(stat.min, stat.unit)}
                    </dd>
                    <dd className="text-right tabular-nums">
                      {formatWithUnit(stat.avg, stat.unit)}
                    </dd>
                    <dd className="text-right tabular-nums">
                      {formatWithUnit(stat.max, stat.unit)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {chart.series.length > 1 && (
            <div className="mt-2 flex justify-end gap-3 text-xs">
              <button
                className="min-h-6 py-1 font-mono font-bold text-foreground underline decoration-2 underline-offset-2 hover:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={() => setHidden(new Set())}
                type="button"
              >
                Tampilkan semua
              </button>
              <button
                className="min-h-6 py-1 font-mono font-bold text-foreground underline decoration-2 underline-offset-2 hover:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={() =>
                  setHidden(new Set(chart.series.map((series) => series.key)))
                }
                type="button"
              >
                Sembunyikan semua
              </button>
            </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function ChartGrid({
  charts,
  stats,
  className = "xl:grid-cols-2",
}: {
  charts: ChartSpec[]
  stats?: SeriesStat[]
  className?: string
}) {
  // Fine pointers get hover; touch screens get tap-to-pin so the tooltip stays
  // readable instead of disappearing under the finger.
  const hover = useSyncExternalStore(
    subscribePointerChange,
    isFinePointer,
    () => true
  )
  if (!charts.length) return null
  return (
    <div className={`grid gap-6 ${className}`}>
      {charts.map(({ name, chart, stats: chartStats, subtitle, down }) => (
        <ChartCard
          chart={chart}
          down={down}
          hover={hover}
          key={name}
          name={name}
          subtitle={subtitle}
          stats={chartStats ?? stats}
        />
      ))}
    </div>
  )
}
