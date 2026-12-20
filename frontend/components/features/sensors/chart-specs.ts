import { type Metric } from "@/lib/api"
import { type MetricResolver } from "./views/resolver"
import { defaultResolver, type ChartSpec } from "./chart-types"
import { displayName, groupBy, makeChart } from "./chart-utils"

// Interface points are split further: one plot per interface (ifIndex) and per
// template category, because unrelated scales (traffic bps, optical dBm, module
// °C) never belong on one axis. Interface points are split further: one plot
// per interface (ifIndex) and per template category.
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
