import { type Metric } from "@/lib/api"

import { Card } from "./card"
import { defaultResolver } from "./chart-types"
import { type MetricResolver } from "./views/resolver"
import {
  displayName,
  formatBytes,
  formatWithUnit,
  makeChart,
} from "./chart-utils"

// One card builder for every graph widget. The template decides what becomes a
// card and how it reads: scalar/state kinds and trends flagged `card` (the ping
// family) are one tile per metric with thresholds; a caller that wants one tile
// per trend series (the "card" widget) passes trends: true. No metric name or
// poll group is special-cased here.

type Status = "good" | "warn" | "bad"

export type GraphCard = {
  key: string
  label: string
  text: string
  status: Status | null
}

function statusFor(
  thresholds: { warn: number; bad: number } | undefined,
  value: number | null
): Status | null {
  if (!thresholds || value === null) return null
  if (value >= thresholds.bad) return "bad"
  if (value >= thresholds.warn) return "warn"
  return "good"
}

function fmtNumber(value: number) {
  return Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1)
}

// Scalar text from the template's format/unit; scale is undone the same way
// makeChart applies it (sysUpTime TimeTicks → seconds).
function formatScalar(value: number, view: ReturnType<MetricResolver["resolve"]>) {
  const scaled = view.scale ? value * view.scale : value
  switch (view.format) {
    case "int":
      return Intl.NumberFormat("id-ID").format(scaled)
    case "uptime": {
      const total = Math.max(0, Math.round(scaled))
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      return days > 0 ? `${days}d ${hours}h` : `${hours}h`
    }
    case "%":
      return `${fmtNumber(scaled)}%`
    case "°C":
      return `${fmtNumber(scaled)} °C`
    case "ms":
      return `${fmtNumber(scaled)} ms`
    case "bytes":
      return formatBytes(scaled)
    default:
      return `${fmtNumber(scaled)} ${view.unit ?? ""}`.trim()
  }
}

// stateTrue records which raw value means "up"; the other value is "down".
function stateText(value: number, stateTrue: "up" | "down" | undefined) {
  const up = stateTrue === "down" ? value === 0 : value !== 0
  return up ? "Up" : "Down"
}

// Backend display_value knows the vendor's polarity (gauge rows report 0 = OK,
// the mtxrHl*State scalars 1 = OK), so trust it over the template flag.
function stateLabel(point: Metric, stateTrue: "up" | "down" | undefined) {
  if (point.display_value)
    return point.display_value === "OK" || point.display_value === "Up"
      ? "Up"
      : "Down"
  return stateText(point.value, stateTrue)
}

export function buildCards(
  points: Metric[],
  groupOf: (metric: string) => string | undefined,
  resolver: MetricResolver = defaultResolver,
  opts: { trends?: boolean; interfaces?: string[]; deviceName?: string } = {}
): GraphCard[] {
  const selected = new Set(opts.interfaces ?? [])
  const visible = selected.size
    ? points.filter((point) => selected.has(String(point.labels?.ifIndex ?? "")))
    : points
  const prefix = opts.deviceName ? `${opts.deviceName} · ` : ""
  const keyOf = (key: string) =>
    opts.deviceName ? `${opts.deviceName}|${key}` : key

  // Trend series (the "card" widget): one tile per series, latest sample.
  if (opts.trends) {
    const chart = makeChart(
      visible.filter(
        (point) => resolver.resolve(point.metric, groupOf(point.metric)).kind === "trend"
      ),
      resolver
    )
    const rows = [...chart.data].sort(
      (a, b) => Number(a.timestamp) - Number(b.timestamp)
    )
    return chart.series.map((series) => {
      const values = rows
        .map((row) => row[series.key])
        .filter((value) => Number.isFinite(value))
      const last = values.length ? values[values.length - 1] : null
      return {
        key: keyOf(`${series.metric}|${series.seriesId}|${series.label}`),
        label: prefix + series.label,
        text: last === null ? "—" : formatWithUnit(last, series.unit),
        status: null,
      }
    })
  }

  // Scalar, state, and template `card` trends: one tile per metric, latest wins.
  const latest = new Map<string, Metric>()
  for (const point of visible) {
    const view = resolver.resolve(point.metric, groupOf(point.metric))
    if (view.kind !== "scalar" && view.kind !== "state" && !view.card) continue
    const current = latest.get(point.metric)
    if (!current || Date.parse(point.ts) > Date.parse(current.ts))
      latest.set(point.metric, point)
  }

  // Reachability is the availability state flag, recognised by its template
  // section rather than its name. While it reports down the scalar readings are
  // stale, so they show "—" instead of a green uptime.
  let unreachable = false
  for (const point of latest.values()) {
    const view = resolver.resolve(point.metric, groupOf(point.metric))
    if (view.kind === "state" && view.section === "availability")
      unreachable = stateLabel(point, view.stateTrue) === "Down"
  }

  const cards: GraphCard[] = []
  for (const point of latest.values()) {
    const view = resolver.resolve(point.metric, groupOf(point.metric))
    if (view.kind === "state") {
      const text = stateLabel(point, view.stateTrue)
      cards.push({
        key: keyOf(point.metric),
        label: prefix + (view.label ?? displayName(point)),
        text,
        status: text === "Up" ? "good" : "bad",
      })
      continue
    }
    cards.push({
      key: keyOf(point.metric),
      label: prefix + (view.label ?? displayName(point)),
      text: unreachable ? "—" : formatScalar(point.value, view),
      status: unreachable ? null : statusFor(view.thresholds, point.value),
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

export function CardGrid({
  cards,
  layout = "group",
}: {
  cards: GraphCard[]
  // "grid" = one tile per series (the card widget); "group" = a few tiles
  // sharing one card (system latency/uptime).
  layout?: "grid" | "group"
}) {
  if (!cards.length) return null
  if (layout === "grid") {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {cards.map((card) => (
          <Card
            className="flex flex-col gap-2 border-l-[6px] border-l-primary p-4"
            key={card.key}
          >
            <p className="truncate font-mono text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {card.label}
            </p>
            <p className="font-heading text-3xl leading-none tabular-nums">
              {card.text}
            </p>
          </Card>
        ))}
      </div>
    )
  }
  // A handful of tiles share one card split into columns (latency, jitter and
  // loss are one quality-of-link story), with room for a status badge.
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
          </div>
        )
      })}
    </Card>
  )
}
