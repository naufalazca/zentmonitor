import { type Metric } from "@/lib/api"
import { groupBy, toCharts, type ChartSpec } from "./chart"
import { Card } from "./card"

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
  const hasLatency = points.some((p) => p.metric === "icmp.rtt_avg_ms")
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
    })
  }
  if (loss !== null) {
    cards.push({
      key: "loss",
      label: "Packet Loss",
      text: fmt(loss, "%"),
      status: statusFor(thresholds.loss, loss),
    })
  }
  return cards
}

const statusLabels = {
  bad: { text: "Buruk", className: "text-destructive" },
  warn: { text: "Waspada", className: "text-warning" },
  good: { text: "Baik", className: "text-success" },
} as const

const cols = ["", "", "sm:grid-cols-2", "sm:grid-cols-3"] as const

// Latency, jitter and loss are one quality-of-link story, so they share a
// single card split into columns instead of three separate tiles.
export function SystemCardGrid({ cards }: { cards: SystemCard[] }) {
  if (!cards.length) return null
  return (
    <Card
      className={`grid divide-y-2 divide-border ${cols[cards.length] ?? ""} sm:divide-x-2 sm:divide-y-0`}
    >
      {cards.map((card) => {
        const status = card.status ? statusLabels[card.status] : null
        return (
          <div className="flex flex-col gap-2 p-4" key={card.key}>
            <div className="flex items-center justify-between gap-2">
              <p className="truncate font-mono text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {card.label}
              </p>
              {status && (
                <span
                  className={`shrink-0 border-2 border-current px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${status.className}`}
                >
                  {status.text}
                </span>
              )}
            </div>
            <p className="font-heading text-3xl leading-none tabular-nums">
              {card.text}
            </p>
            {card.detail && (
              <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {card.detail}
              </p>
            )}
          </div>
        )
      })}
    </Card>
  )
}
