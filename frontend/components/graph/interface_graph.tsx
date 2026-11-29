import { type Metric } from "@/lib/api"
import { groupBy, opticalMetrics, toCharts, type ChartSpec } from "./chart"

// Interface charts are always scoped to the selected ifIndexes. Order is fixed:
// Traffic, then Optical Power (SFP only), then Error Rates, then any remaining
// per-interface metric.
const names = {
  traffic: "Traffic",
  optical: "Optical Power",
  errorRates: "Error Rates",
  interfaces: "Interfaces",
}
const order = ["traffic", "optical", "errorRates"]

const skip = new Set(["ifSpeed", "ifHighSpeed", "ifOperStatus"])

export function buildInterfaceCharts(
  points: Metric[],
  selectedInterfaces: string[]
): ChartSpec[] {
  const selected = new Set(selectedInterfaces)
  const grouped = groupBy(points, (p) => {
    if (skip.has(p.metric)) return null
    const ifIndex = p.labels?.ifIndex
    if (ifIndex === undefined || !selected.has(String(ifIndex))) return null
    const m = p.metric
    if (opticalMetrics.has(m)) return "optical"
    if (m === "ifInErrors" || m === "ifOutErrors") return "errorRates"
    if (m === "ifInOctets" || m === "ifOutOctets") return "traffic"
    return m
  })
  return toCharts(grouped, names, order)
}
