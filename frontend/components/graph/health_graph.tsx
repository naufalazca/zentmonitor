import { type Metric } from "@/lib/api"
import {
  groupBy,
  hiddenMetrics,
  opticalMetrics,
  toCharts,
  type ChartSpec,
} from "./chart"

// Health charts: fans and CPU temperature get their own charts; the remaining
// health scalars share one "Health" chart. Optical power is lifted into the
// interfaces group and PSU state is shown as cards, so both are skipped here.
const lifted = new Set([
  ...opticalMetrics,
  "mtxrHlPowerSupplyState",
  "mtxrHlBackupPowerSupplyState",
])

const names = {
  fans: "Fans",
  cpuTemperature: "CPU Temperature",
  health: "Health",
}
const order = ["fans", "cpuTemperature", "health"]

export function buildHealthCharts(points: Metric[]): ChartSpec[] {
  const grouped = groupBy(points, (p) => {
    if (hiddenMetrics.has(p.metric) || lifted.has(p.metric)) return null
    if (["mtxrHlFanSpeed1", "mtxrHlFanSpeed2"].includes(p.metric)) return "fans"
    if (p.metric === "mtxrHlProcessorTemperature") return "cpuTemperature"
    return "health"
  })
  return toCharts(grouped, names, order)
}
