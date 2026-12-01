"use client"

import { useMemo, useSyncExternalStore, useState } from "react"
import {
  CartesianGrid,
  Label,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { type Metric } from "@/lib/api"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./card"

// Optical power and module temperature are polled under the health group but are
// per-interface (keyed by ifIndex). Surface them with the interfaces instead of
// the health roll-up, so an SFP link's bytes, power and temperature read together.
export const opticalMetrics = new Set([
  "mtxrOpticalRxPower",
  "mtxrOpticalTxPower",
  "mtxrOpticalTemperature",
])

export const hiddenMetrics = new Set([
  "icmp.sent",
  "icmp.recv",
  "icmp.up",
  "sysUpTime",
  "mtxrHlProcessorFrequency",
])

// Series colors come from the theme chart tokens so they track light/dark mode
// instead of being hardcoded. Beyond the palette, dash patterns keep series
// distinct.
const colors = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--color-info)",
  "var(--color-warning)",
  "var(--color-success)",
  "var(--color-destructive)",
  "var(--primary)",
]

// A different dash per series keeps near-identical lines readable even where
// they overlap, instead of the last-drawn line hiding the ones below it.
const dashes = ["", "6 3", "2 3", "10 3 2 3"]

export type Chart = { data: Record<string, number>[]; series: Series[] }
type Axis = "rate" | "count"
type Series = { key: string; label: string; axis: Axis; unit: string }
export type ChartSpec = { name: string; chart: Chart }

// ifIn* is traffic received by the device (download); ifOut* is sent (upload).
// Mirrors backend metric_display so labels stay right even without `display`.
const fallbackDisplay: Record<string, string> = {
  ifInOctets: "Download",
  ifOutOctets: "Upload",
  ifInErrors: "Download Errors",
  ifOutErrors: "Upload Errors",
}

function displayName(metric: Metric) {
  return metric.display || fallbackDisplay[metric.metric] || metric.metric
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

function isCounter(metric: string) {
  // ifInOctets/ifOutOctets are converted to bps by the poller before storage,
  // so they must not be diffed again here. Errors are still raw counters.
  return ["ifInErrors", "ifOutErrors"].includes(metric)
}

// PRTG runs a left axis for throughput and a right axis for packet counts. Any
// series whose values are not a rate (line speed, octets already turned to bps)
// goes left; error counters and other pure counts go right. This keeps a
// traffic+error interface sensor readable on one chart, PRTG-style.
export function axisFor(metric: string): Axis {
  if (/error/i.test(metric)) return "count"
  return "rate"
}

// Per-series unit for axis labels, legend suffixes and the Max callout.
export function unitFor(metric: string, display?: string): string {
  const text = `${metric} ${display ?? ""}`
  if (/fan|rpm/i.test(text)) return "rpm"
  if (/temp/i.test(text)) return "°C"
  if (/optical|power|dbm|mtxroptical/i.test(text)) return "dBm"
  if (/latency|jitter|rtt/i.test(text)) return "ms"
  if (/error/i.test(text)) return "/s"
  if (/octet|byte|speed|traffic/i.test(text)) return "bps"
  return ""
}

export function isTotalBytes(metric: string) {
  return /(?:Total|Used)Bytes$/.test(metric)
}

function ratePoints(metrics: Metric[]) {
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
    if (!sorted.length || !isCounter(sorted[0].metric)) return sorted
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

export function makeChart(metrics: Metric[]): Chart {
  const keys = new Map<string, Series>()
  const data = new Map<number, Record<string, number>>()
  for (const point of ratePoints(metrics).sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
  )) {
    const labels = point.labels ?? {}
    const identity =
      labels.ifIndex !== undefined
        ? String(labels.ifIndex)
        : labels.pon_id !== undefined
          ? `${String(labels.pon_id)}|${String(labels.onu_id ?? "")}|${point.metric}`
          : JSON.stringify(labels)
    const key = `${point.metric}|${identity}`
    let series = keys.get(key)
    if (!series) {
      series = {
        key: `series_${keys.size}`,
        label: seriesName(point),
        axis: axisFor(point.metric),
        unit: unitFor(point.metric, point.display),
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
    row[series.key] = series.unit === "dBm" ? -point.value : point.value
  }
  return { data: [...data.values()], series: [...keys.values()] }
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(value)
}

function formatDateTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(value)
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

// toCharts turns a key→points map into ordered chart specs. Keys not in `names`
// fall back to the group label or the last resort name.
export function toCharts(
  grouped: Map<string, Metric[]>,
  names: Record<string, string>,
  order: string[] = []
) {
  const rank = (k: string) => {
    const i = order.indexOf(k)
    return i === -1 ? order.length : i
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, values]) => ({
      name: names[key] ?? (values[0] ? displayName(values[0]) : key),
      chart: makeChart(values),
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
function formatWithUnit(value: number, unit: string) {
  // dBm series are plotted inverted (see makeChart) so they rise from a 0
  // baseline; flip back to the real negative dBm for the tooltip.
  if (unit === "dBm") return `${(-value).toFixed(2)} dBm`
  if (unit === "°C") return `${value.toFixed(1)} °C`
  if (unit === "rpm") return `${formatValue(value, "rpm")} rpm`
  if (unit === "ms") return `${formatValue(value)} ms`
  if (unit === "/s") return `${formatValue(value)}/s`
  if (unit === "bps") return `${formatValue(value)}bps`
  return formatValue(value)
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
      className="rounded-[10px] glass px-2.5 py-2 text-xs text-popover-foreground shadow-lg"
      style={{
        maxWidth: "min(280px, calc(100vw - 48px))",
        overflowWrap: "anywhere",
      }}
    >
      <p className="mb-0.5 font-semibold text-muted-foreground">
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
                className="size-2 shrink-0 rounded-full"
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

function SeriesSwatch({
  color,
  dash,
  muted,
}: {
  color: string
  dash: string
  muted: boolean
}) {
  return (
    <svg aria-hidden="true" className="h-2 w-5 shrink-0" viewBox="0 0 20 8">
      <line
        stroke={muted ? "var(--muted-foreground)" : color}
        strokeDasharray={dash || undefined}
        strokeLinecap="round"
        strokeWidth={2.5}
        x1="1"
        x2="19"
        y1="4"
        y2="4"
      />
    </svg>
  )
}

function ChartCard({
  name,
  chart,
  hover,
}: {
  name: string
  chart: Chart
  hover: boolean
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
  const rateUnit =
    chart.series.find((series) => series.axis === "rate" && series.unit)
      ?.unit ?? ""
  const hasCount = chart.series.some((series) => series.axis === "count")
  const units = Object.fromEntries(
    chart.series.map((series) => [series.key, series.unit])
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
  const peakLabel = chart.series.find(
    (series) => series.key === peak?.key
  )?.label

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
    <Card className="min-w-0 transition-shadow hover:shadow-md">
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <CardDescription>
          {chart.series.length - hidden.size}/{chart.series.length} tampil
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="p-2 sm:p-4">
          <div className="h-[260px] w-full sm:h-[320px]">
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
                  <circle cx="48" cy="16" fill="var(--destructive)" r="4" />
                </svg>
                Tidak ada data
              </div>
            ) : (
              <ResponsiveContainer height="100%" width="100%">
                <LineChart
                  data={data}
                  margin={{ top: 16, right: 16, left: 0, bottom: 4 }}
                >
                  <CartesianGrid stroke="var(--border)" vertical />
                  <XAxis
                    dataKey="timestamp"
                    domain={["dataMin", "dataMax"]}
                    minTickGap={24}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickFormatter={formatTick}
                    tickLine={false}
                    type="number"
                  />
                  <YAxis
                    domain={[0, "auto"]}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickCount={5}
                    tickFormatter={(value) =>
                      rateUnit === "dBm"
                        ? formatValue(-Number(value))
                        : formatValue(Number(value), rateUnit)
                    }
                    tickLine={false}
                    width={56}
                    yAxisId="rate"
                  >
                    {rateUnit && (
                      <Label
                        angle={-90}
                        position="insideLeft"
                        style={{
                          fill: "var(--muted-foreground)",
                          fontSize: 11,
                          textAnchor: "middle",
                        }}
                        value={rateUnit}
                      />
                    )}
                  </YAxis>
                  {hasCount && (
                    <YAxis
                      domain={[0, "auto"]}
                      orientation="right"
                      tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                      tickCount={5}
                      tickFormatter={(value) =>
                        formatValue(Number(value), rateUnit)
                      }
                      tickLine={false}
                      width={48}
                      yAxisId="count"
                    >
                      <Label
                        angle={90}
                        position="insideRight"
                        style={{
                          fill: "var(--muted-foreground)",
                          fontSize: 11,
                          textAnchor: "middle",
                        }}
                        value="/s"
                      />
                    </YAxis>
                  )}
                  <Tooltip
                    content={
                      <ChartTooltip
                        formatLabel={formatTooltipTime}
                        units={units}
                      />
                    }
                    cursor={{
                      stroke: "var(--muted-foreground)",
                      strokeDasharray: "4 4",
                    }}
                    filterNull={false}
                    isAnimationActive={false}
                    shared
                    trigger={hover ? "hover" : "click"}
                    wrapperStyle={{ outline: "none", zIndex: 20 }}
                  />
                  {chart.series.map((series, index) => {
                    const color = colors[index % colors.length]
                    const dash =
                      dashes[Math.floor(index / colors.length) % dashes.length]
                    return (
                      <Line
                        activeDot={{ r: 5, strokeWidth: 2, fill: color }}
                        connectNulls={false}
                        dataKey={series.key}
                        dot={false}
                        hide={hidden.has(series.key)}
                        key={series.key}
                        name={series.label}
                        stroke={color}
                        strokeDasharray={dash || undefined}
                        strokeWidth={2}
                        type="linear"
                        yAxisId={series.axis}
                      />
                    )
                  })}
                  {peak && !hidden.has(peak.key) && (
                    <ReferenceDot
                      fill="var(--foreground)"
                      ifOverflow="extendDomain"
                      r={2.5}
                      stroke="var(--background)"
                      strokeWidth={1.5}
                      x={peak.timestamp}
                      y={peak.value}
                      yAxisId={peak.axis}
                    >
                      <Label
                        offset={10}
                        position="top"
                        style={{
                          fill: "var(--muted-foreground)",
                          fontSize: 10,
                          fontWeight: 600,
                        }}
                        value={`Max ${
                          peak.unit === "dBm"
                            ? `${(-peak.value).toFixed(2)} dBm`
                            : `${formatValue(peak.value, peak.unit)} ${
                                peak.unit || peakLabel || ""
                              }`
                        }`}
                      />
                    </ReferenceDot>
                  )}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
        {chart.series.length > 1 && (
          <div className="border-t px-3 py-2.5 sm:px-4">
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {chart.series.map((series, index) => {
                const color = colors[index % colors.length]
                const dash =
                  dashes[Math.floor(index / colors.length) % dashes.length]
                const off = hidden.has(series.key)
                return (
                  <button
                    aria-pressed={!off}
                    className={`inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md px-1 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${off ? "text-muted-foreground hover:bg-muted" : "hover:bg-muted"}`}
                    key={series.key}
                    onClick={() => toggle(series.key)}
                    title={series.label}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-4 shrink-0 place-items-center rounded-[3px] border ${off ? "border-border bg-background" : "border-primary bg-primary text-primary-foreground"}`}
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
                    <SeriesSwatch color={color} dash={dash} muted={off} />
                    <span className={`truncate ${off ? "line-through" : ""}`}>
                      {series.label}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="mt-2 flex justify-end gap-3 text-xs">
              <button
                className="font-medium text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
                onClick={() => setHidden(new Set())}
                type="button"
              >
                Tampilkan semua
              </button>
              <button
                className="font-medium text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
                onClick={() =>
                  setHidden(new Set(chart.series.map((series) => series.key)))
                }
                type="button"
              >
                Sembunyikan semua
              </button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function ChartGrid({ charts }: { charts: ChartSpec[] }) {
  // Fine pointers get hover; touch screens get tap-to-pin so the tooltip stays
  // readable instead of disappearing under the finger.
  const hover = useSyncExternalStore(
    subscribePointerChange,
    isFinePointer,
    () => true
  )
  if (!charts.length) return null
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      {charts.map(({ name, chart }) => (
        <ChartCard chart={chart} hover={hover} key={name} name={name} />
      ))}
    </div>
  )
}
