import { type Metric } from "@/lib/api"
import { groupBy, hiddenMetrics, toCharts, type ChartSpec } from "./chart"

// Other charts: all table-derived gauge metrics in one chart.
export function buildOtherCharts(points: Metric[]): ChartSpec[] {
  return toCharts(
    groupBy(points, (p) => (hiddenMetrics.has(p.metric) ? null : "other")),
    {
      other: "Other",
    }
  )
}
