import { type Metric } from "@/lib/api"
import { makeChart, type ChartSpec } from "./chart"

// One PRTG-style sensor per interface: a single chart carrying that interface's
// traffic, optical power and error series together. Throughput and error counts
// land on separate Y axes (see axisFor), so a busy link and its error counter
// stay legible on the same plot instead of fighting over one scale.
const skip = new Set(["ifSpeed", "ifHighSpeed", "ifOperStatus"])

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
  return ids.map((id) => {
    const ifPoints = byInterface.get(id)!
    const name = ifPoints.find((point) => typeof point.labels?.name === "string")
      ?.labels?.name
    const label = typeof name === "string" && name ? name : `Interface ${id}`
    const chart = makeChart(ifPoints)
    // The card title already names the interface, so strip the " · <label>"
    // suffix from each legend entry.
    for (const series of chart.series)
      series.label = series.label.replace(` · ${label}`, "")
    return { name: label, chart }
  })
}
