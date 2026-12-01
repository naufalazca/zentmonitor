import { type Metric } from "@/lib/api"
import { makeChart, opticalMetrics, type ChartSpec } from "./chart"

// Per interface, split into separate PRTG-style sensors instead of cramming
// everything onto one plot: Traffic (bytes), Power (RX/TX dBm), Temperature and
// Errors each get their own card, so unrelated scales never share a chart —
// a °C reading would otherwise flatten the dBm lines onto one axis.
const skip = new Set(["ifSpeed", "ifHighSpeed", "ifOperStatus"])

const categoryOrder = ["traffic", "power", "temperature", "errors"]
const categoryNames: Record<string, string> = {
  traffic: "Traffic",
  power: "Optical Power",
  temperature: "Temperature",
  errors: "Errors",
}

function categoryFor(metric: string) {
  if (/temp/i.test(metric)) return "temperature"
  if (opticalMetrics.has(metric)) return "power"
  if (/error/i.test(metric)) return "errors"
  return "traffic"
}

export function buildInterfaceCharts(
  points: Metric[],
  selectedInterfaces: string[]
): ChartSpec[] {
  const selected = new Set(selectedInterfaces)
  const byInterface = new Map<string, Metric[]>()
  for (const point of points) {
    if (skip.has(point.metric)) continue
    const ifIndex = point.labels?.ifIndex
    if (ifIndex === undefined || !selected.has(String(ifIndex))) continue
    const id = String(ifIndex)
    const bucket = byInterface.get(id)
    if (bucket) bucket.push(point)
    else byInterface.set(id, [point])
  }

  const ids = [...byInterface.keys()].sort((a, b) => Number(a) - Number(b))
  const out: ChartSpec[] = []
  for (const id of ids) {
    const ifPoints = byInterface.get(id)!
    const name = ifPoints.find(
      (point) => typeof point.labels?.name === "string"
    )?.labels?.name
    const label = typeof name === "string" && name ? name : `Interface ${id}`
    const byCategory = new Map<string, Metric[]>()
    for (const point of ifPoints) {
      const category = categoryFor(point.metric)
      const bucket = byCategory.get(category)
      if (bucket) bucket.push(point)
      else byCategory.set(category, [point])
    }
    for (const category of categoryOrder) {
      const categoryPoints = byCategory.get(category)
      if (!categoryPoints?.length) continue
      const chart = makeChart(categoryPoints)
      // The card title already names the interface, so strip the " · <label>"
      // suffix from each legend entry.
      for (const series of chart.series)
        series.label = series.label.replace(` · ${label}`, "")
      out.push({ name: `${label} · ${categoryNames[category]}`, chart })
    }
  }
  return out
}
