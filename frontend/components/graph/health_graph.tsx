import { type Metric } from "@/lib/api"
import {
  displayName,
  groupBy,
  hiddenMetrics,
  opticalMetrics,
  toCharts,
  type ChartSpec,
} from "./chart"

// Health charts: every health scalar gets its own chart — fans and CPU
// temperature included — so each sensor reads on its own scale instead of
// being crowded into one shared "Health" plot. Optical power is lifted into
// the interfaces group and PSU state is shown as cards, so both are skipped.
const lifted = new Set([
  ...opticalMetrics,
  "mtxrHlPowerSupplyState",
  "mtxrHlBackupPowerSupplyState",
])

export function buildHealthCharts(points: Metric[]): ChartSpec[] {
  const grouped = groupBy(points, (p) => {
    if (hiddenMetrics.has(p.metric) || lifted.has(p.metric)) return null
    // On/off state metrics (PSU, fan-state…) render as cards, not graphs.
    if (/state/i.test(p.metric)) return null
    // SFP temperature is shown per-interface (see opticalMetrics), so drop any
    // stale device-wide sfp gauge rows from health.
    if (/sfp/i.test(p.metric)) return null
    // All fan speeds share one chart instead of one card/plot per fan.
    if (/fan/i.test(p.metric)) return "fans"
    // All CPU temperature readings share one "CPU Temperature" chart.
    if (/cpu.*temp|temp.*cpu|mtxrHlProcessorTemperature/i.test(p.metric))
      return "cpuTemperature"
    // All board temperature readings share one "Board Temperature" chart.
    if (/board.*temp|temp.*board/i.test(p.metric)) return "boardTemperature"
    return p.metric
  })
  const names: Record<string, string> = {
    fans: "Fans",
    cpuTemperature: "CPU Temperature",
    boardTemperature: "Board Temperature",
  }
  for (const [metric, values] of grouped)
    if (!names[metric])
      names[metric] = values[0] ? displayName(values[0]) : metric
  return toCharts(grouped, names, [
    "fans",
    "cpuTemperature",
    "boardTemperature",
  ])
}
