import { type Metric } from "@/lib/api"
import {
  displayName,
  groupBy,
  hiddenMetrics,
  toCharts,
  type ChartSpec,
} from "./chart"

// Other charts: each leftover metric gets its own chart rather than one shared
// "Other" plot, so unrelated gauges don't fight over one Y scale.
export function buildOtherCharts(points: Metric[]): ChartSpec[] {
  const grouped = groupBy(points, (p) =>
    hiddenMetrics.has(p.metric) ? null : p.metric
  )
  const names: Record<string, string> = {}
  for (const [metric, values] of grouped)
    names[metric] = values[0] ? displayName(values[0]) : metric
  return toCharts(grouped, names)
}
