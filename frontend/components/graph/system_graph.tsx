import { type Metric } from "@/lib/api"
import { groupBy, toCharts, type ChartSpec } from "./chart"

// System charts: ICMP latency / jitter / packet loss, plus a catch-all System
// chart for any other scalar in the group.
const names = {
  latency: "Latency",
  jitter: "Jitter",
  packetLoss: "Packet Loss",
  system: "System",
}
const order = ["latency", "jitter", "packetLoss", "system"]

const latency = new Set([
  "icmp.rtt_avg_ms",
  "icmp.rtt_min_ms",
  "icmp.rtt_max_ms",
  "icmp.rtt_stddev_ms",
])

export function buildSystemCharts(points: Metric[]): ChartSpec[] {
  const grouped = groupBy(points, (p) => {
    if (latency.has(p.metric)) return "latency"
    if (p.metric === "icmp.jitter_ms") return "jitter"
    if (p.metric === "icmp.loss_pct") return "packetLoss"
    return "system"
  })
  return toCharts(grouped, names, order)
}
