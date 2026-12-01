import { type Metric } from "@/lib/api"
import { groupBy, toCharts, type ChartSpec } from "./chart"
import { Card, Sparkline } from "./card"

// ICMP latency / jitter / packet loss read faster as one number + trend than as
// overlapping 4-line charts, so they render as stat cards (see buildSystemCards)
// and only the catch-all System scalars become a chart.
const names = { system: "System" }
const order = ["system"]

const latency = new Set([
  "icmp.rtt_avg_ms",
  "icmp.rtt_min_ms",
  "icmp.rtt_max_ms",
  "icmp.rtt_stddev_ms",
])

const cardMetrics = new Set([
  ...latency,
  "icmp.jitter_ms",
  "icmp.loss_pct",
])

export function buildSystemCharts(points: Metric[]): ChartSpec[] {
  const grouped = groupBy(points, (p) => {
    if (cardMetrics.has(p.metric)) return null
    return "system"
  })
  return toCharts(grouped, names, order)
}

type Status = "good" | "warn" | "bad"

export type SystemCard = {
  key: string
  label: string
  text: string
  status: Status | null
  spark: number[]
  detail?: string
}

// Ordered ascending [warn, bad] cut-offs. Deliberately simple defaults — tune
// per deployment if a device's link budget needs different bands.
const thresholds: Record<string, [number, number]> = {
  latency: [30, 80],
  jitter: [10, 30],
  loss: [1, 3],
}

function statusFor(bands: [number, number] | undefined, value: number | null) {
  if (!bands || value === null) return null
  if (value >= bands[1]) return "bad" as const
  if (value >= bands[0]) return "warn" as const
  return "good" as const
}

// Sorted series for one metric name (by timestamp), values only.
function seriesOf(points: Metric[], metric: string) {
  return points
    .filter((p) => p.metric === metric)
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
    .map((p) => p.value)
}

function latest(points: Metric[], metric: string): number | null {
  let best: Metric | null = null
  for (const p of points) {
    if (p.metric !== metric) continue
    if (!best || Date.parse(p.ts) > Date.parse(best.ts)) best = p
  }
  return best ? best.value : null
}

function fmt(value: number | null, unit: string) {
  if (value === null) return "—"
  const text =
    Math.abs(value) >= 100
      ? value.toFixed(0)
      : Math.abs(value) >= 10
        ? value.toFixed(1)
        : value.toFixed(2)
  return `${text} ${unit}`.trim()
}

export function buildSystemCards(points: Metric[]): SystemCard[] {
  const avgSpark = seriesOf(points, "icmp.rtt_avg_ms")
  const hasLatency = avgSpark.length > 0
  if (!hasLatency && !points.some((p) => cardMetrics.has(p.metric))) return []

  // The poller writes rtt_avg_ms = 0 when no replies arrive, so 0 is not "fast"
  // latency — it means the host is down. Report that as unknown instead of a
  // green card.
  const unreachable =
    latest(points, "icmp.up") === 0 || latest(points, "icmp.loss_pct") === 100

  const min = latest(points, "icmp.rtt_min_ms")
  const max = latest(points, "icmp.rtt_max_ms")
  const jitter = latest(points, "icmp.jitter_ms")
  const loss = latest(points, "icmp.loss_pct")

  const cards: SystemCard[] = []
  if (hasLatency) {
    const avg = unreachable ? null : latest(points, "icmp.rtt_avg_ms")
    cards.push({
      key: "latency",
      label: "Latency",
      text: fmt(avg, "ms"),
      status: statusFor(thresholds.latency, avg),
      spark: avgSpark,
      detail:
        min !== null && max !== null
          ? `min ${fmt(min, "ms")} · max ${fmt(max, "ms")}`
          : undefined,
    })
  }
  if (jitter !== null) {
    cards.push({
      key: "jitter",
      label: "Jitter",
      text: fmt(jitter, "ms"),
      status: statusFor(thresholds.jitter, jitter),
      spark: seriesOf(points, "icmp.jitter_ms"),
    })
  }
  if (loss !== null) {
    cards.push({
      key: "loss",
      label: "Packet Loss",
      text: fmt(loss, "%"),
      status: statusFor(thresholds.loss, loss),
      spark: seriesOf(points, "icmp.loss_pct"),
    })
  }
  return cards
}

const statusLabels = {
  bad: { text: "Buruk", className: "text-destructive" },
  warn: { text: "Waspada", className: "text-warning" },
  good: { text: "Baik", className: "text-success" },
} as const

export function SystemCardGrid({ cards }: { cards: SystemCard[] }) {
  if (!cards.length) return null
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((card) => {
        const status = card.status ? statusLabels[card.status] : null
        return (
          <Card className="flex flex-col gap-2 p-4" key={card.key}>
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-medium text-muted-foreground">
                {card.label}
              </p>
              {status && (
                <span
                  className={`shrink-0 text-xs font-semibold ${status.className}`}
                >
                  {status.text}
                </span>
              )}
            </div>
            <p className="font-mono text-2xl font-semibold tracking-tight tabular-nums">
              {card.text}
            </p>
            {card.spark.length > 1 && (
              <Sparkline
                className="h-8 w-full"
                stroke={
                  card.status === "bad"
                    ? "var(--destructive)"
                    : card.status === "warn"
                      ? "var(--color-warning)"
                      : "var(--chart-1)"
                }
                values={card.spark}
              />
            )}
            {card.detail && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {card.detail}
              </p>
            )}
          </Card>
        )
      })}
    </div>
  )
}
