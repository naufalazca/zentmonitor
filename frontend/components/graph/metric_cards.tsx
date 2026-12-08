import { type Metric } from "@/lib/api"

import { Card } from "./card"
import { formatWithUnit, hiddenMetrics, makeChart } from "./chart"

export type MetricCard = {
  key: string
  label: string
  text: string
}

// Mirrors interface_graph's skipped gauges: link speed/state are not trends and
// would add noise cards next to a bundle's real series.
const skip = new Set(["ifSpeed", "ifHighSpeed", "ifOperStatus"])

// buildMetricCards turns one bundle's history into one card per series, so a
// bundle with many cores/interfaces keeps every series instead of collapsing
// them into a single average. Latest sample is the big number; history is the
// sparkline. Hidden housekeeping metrics (icmp.up, sysUpTime…) are skipped.
// deviceName, when set, prefixes each label and key so cards from different
// devices in one widget never collide or read ambiguously.
export function buildMetricCards(
  points: Metric[],
  interfaces: string[] = [],
  deviceName?: string
): MetricCard[] {
  const selected = new Set(interfaces)
  const visible = points.filter((point) => {
    if (hiddenMetrics.has(point.metric) || skip.has(point.metric)) return false
    if (!selected.size) return true
    return selected.has(String(point.labels?.ifIndex ?? ""))
  })
  if (!visible.length) return []
  const chart = makeChart(visible)
  const rows = [...chart.data].sort(
    (a, b) => Number(a.timestamp) - Number(b.timestamp)
  )
  return chart.series.map((series) => {
    const values = rows
      .map((row) => row[series.key])
      .filter((value) => Number.isFinite(value))
    const last = values.length ? values[values.length - 1] : null
    const base = `${series.metric}|${series.seriesId}|${series.label}`
    return {
      key: deviceName ? `${deviceName}|${base}` : base,
      label: deviceName ? `${deviceName} · ${series.label}` : series.label,
      text: last === null ? "—" : formatWithUnit(last, series.unit),
    }
  })
}

export function MetricCardGrid({ cards }: { cards: MetricCard[] }) {
  if (!cards.length) return null
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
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
