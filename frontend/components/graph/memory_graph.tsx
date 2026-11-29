import { type Metric } from "@/lib/api"
import { groupBy, isTotalBytes, toCharts, type ChartSpec } from "./chart"

// Memory charts exclude Total/Used byte volumes (rendered as capacity cards by
// the parent) and chart everything else, one per metric display name.
export function buildMemoryCharts(points: Metric[]): ChartSpec[] {
  return toCharts(
    groupBy(points, (p) =>
      isTotalBytes(p.metric) ? null : p.display || p.metric
    ),
    {}
  )
}
