import { type Metric } from "@/lib/api"
import { groupBy, toCharts, type ChartSpec } from "./chart"

// CPU charts: all CPU metrics share one chart.
export function buildCpuCharts(points: Metric[]): ChartSpec[] {
  return toCharts(
    groupBy(points, () => "cpu"),
    { cpu: "CPU" }
  )
}
