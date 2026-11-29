"use client"

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { type Metric } from "@/lib/api"

// Optical power is polled under the health group but is per-interface (keyed by
// ifIndex). Surface it with the interfaces instead of the health roll-up.
export const opticalMetrics = new Set([
  "mtxrOpticalRxPower",
  "mtxrOpticalTxPower",
])

export const hiddenMetrics = new Set([
  "icmp.sent",
  "icmp.recv",
  "icmp.up",
  "sysUpTime",
  "mtxrHlProcessorFrequency",
])

const colors = [
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#ca8a04",
  "#dc2626",
  "#16a34a",
  "#ea580c",
]

export type Chart = { data: Record<string, number>[]; series: Series[] }
type Series = { key: string; label: string }
export type ChartSpec = { name: string; chart: Chart }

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
  return name
    ? `${metric.display || metric.metric} · ${name}`
    : metric.display || metric.metric
}

function isCounter(metric: string) {
  // ifInOctets/ifOutOctets are converted to bps by the poller before storage,
  // so they must not be diffed again here. Errors are still raw counters.
  return ["ifInErrors", "ifOutErrors"].includes(metric)
}

export function isTotalBytes(metric: string) {
  return /(?:Total|Used)Bytes$/.test(metric)
}

function ratePoints(metrics: Metric[]) {
  const bySeries = new Map<string, Metric[]>()
  for (const point of metrics) {
    const id = String(point.labels?.ifIndex ?? "")
    bySeries.set(`${point.metric}|${id}`, [
      ...(bySeries.get(`${point.metric}|${id}`) ?? []),
      point,
    ])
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
      series = { key: `series_${keys.size}`, label: seriesName(point) }
      keys.set(key, series)
    } else {
      // The label may improve over time (older rows stored the ONU model name,
      // newer ones the description). Keep the newest non-empty label and treat
      // both as one series so stale duplicates never linger in the legend.
      series.label = seriesName(point)
    }
    const timestamp = Date.parse(point.ts)
    data.set(timestamp, {
      ...(data.get(timestamp) ?? {}),
      timestamp,
      [series.key]: point.value,
    })
  }
  return { data: [...data.values()], series: [...keys.values()] }
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(value)
}

function formatValue(value: number) {
  const units = ["", "k", "M", "G", "T"]
  let scaled = Math.abs(value)
  let unit = 0
  while (scaled >= 1000 && unit < units.length - 1) {
    scaled /= 1000
    unit++
  }
  return `${value < 0 ? "-" : ""}${scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2).replace(/\\.?0+$/, "")} ${units[unit]}`.trim()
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

function formatChartValue(groupName: string, value: number) {
  if (/traffic/i.test(groupName)) return `${formatValue(value)}bps`
  if (/bytes/i.test(groupName)) return `${formatValue(value * 8)}bps`
  if (/optical/i.test(groupName)) return `${value.toFixed(2)} dBm`
  if (/rx power|dbm/i.test(groupName)) return `${value.toFixed(2)} dBm`
  if (!/latency|jitter/i.test(groupName)) return formatValue(value)
  const milliseconds = value > 1000 ? value / 1e6 : value
  const decimals = milliseconds < 1 ? 3 : 2
  return `${milliseconds.toFixed(decimals)} ms`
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
      name: names[key] ?? values[0]?.display ?? key,
      chart: makeChart(values),
    }))
}

export function ChartGrid({ charts }: { charts: ChartSpec[] }) {
  if (!charts.length) return null
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      {charts.map(({ name, chart }) => (
        <article
          className="min-w-0 overflow-hidden rounded-xl border bg-background shadow-xs"
          key={name}
        >
          <div className="border-b px-5 py-4">
            <h2 className="font-semibold">{name}</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {chart.series.length} series
            </p>
          </div>
          <div className="h-[320px] w-full p-4">
            <ResponsiveContainer height="100%" width="100%">
              <LineChart
                data={chart.data}
                margin={{ top: 8, right: 12, left: 4, bottom: 8 }}
              >
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="timestamp"
                  domain={["dataMin", "dataMax"]}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  tickFormatter={formatTime}
                  tickLine={{ stroke: "var(--muted-foreground)" }}
                  type="number"
                />
                <YAxis
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  tickFormatter={(value) =>
                    formatChartValue(name, Number(value))
                  }
                  tickLine={{ stroke: "var(--muted-foreground)" }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--popover)",
                    border: "1px solid var(--border)",
                    borderRadius: "8px",
                    color: "var(--popover-foreground)",
                    boxShadow: "0 4px 12px rgb(0 0 0 / 15%)",
                  }}
                  cursor={{
                    stroke: "var(--muted-foreground)",
                    strokeDasharray: "4 4",
                  }}
                  formatter={(value, series) => [
                    formatChartValue(name, Number(value)),
                    String(series),
                  ]}
                  itemStyle={{ color: "var(--popover-foreground)" }}
                  labelFormatter={(value) => formatTime(Number(value))}
                  labelStyle={{
                    color: "var(--muted-foreground)",
                    fontWeight: 600,
                  }}
                />
                <Legend />
                {chart.series.map((series, index) => (
                  <Line
                    dataKey={series.key}
                    dot={false}
                    key={series.key}
                    name={series.label}
                    stroke={
                      name === "Traffic"
                        ? series.label.startsWith("RX")
                          ? "#16a34a"
                          : "#f97316"
                        : colors[index % colors.length]
                    }
                    strokeWidth={2}
                    type="monotone"
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>
      ))}
    </div>
  )
}
