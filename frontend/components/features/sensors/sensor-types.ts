// One line of a sensor. Interfaces pair download+upload (and RX+TX power)
// into one sensor, exactly like a PRTG traffic sensor: one row, one chart,
// two lines.
export type SensorLine = { metric: string; seriesId: string }

export type SensorAlarm = {
  name: string
  instance?: string
  level?: number
}

export type Sensor = {
  key: string
  group: string
  label: string
  valueLines: { text: string; tone?: "download" | "upload" }[]
  spokenText: string
  series: SensorLine[]
  strip?: string
  section?: string
  ts: string
  status?: "up" | "down" | "warning"
  // Sparkline drawn from the live window; no additional request per row.
  spark?: { values: number[]; unit: string }
  // Present only on sensors backed by a list of active alarms; the dialog
  // renders this list instead of a history chart.
  alarms?: SensorAlarm[]
}

export const sensorGroupOrder = [
  "system",
  "cpu",
  "memory",
  "interfaces",
  "interface-health",
  "health",
  "latency",
  "availability",
  "olt-status",
  "olt",
  "redaman-pelanggan",
  "other",
] as const

// Sections are what the table shows as group headers. Optical/module health is
// keyed by ifIndex just like traffic, so both live under "Interfaces" rather
// than splitting one physical port across two headings.

// A metric's display section, or null when it is never a sensor row on its own
// (hidden housekeeping, link state/speed folded into the traffic row). Scalar,
// state, capacity and volume metrics still get a catalog placeholder row, so
// this stays permissive; the trend-bucket loop filters by kind separately.
export function groupFor(
  metric: string,
  groupOf: Map<string, string>,
  resolver: import("./views/resolver").MetricResolver
): string | null {
  const group = groupOf.get(metric) ?? "other"
  const view = resolver.resolve(metric, group)
  if (view.kind === "hidden" || view.kind === "link") return null
  return view.section ?? group
}

export const sensorSections = [
  { key: "system", label: "System" },
  { key: "cpu", label: "CPU" },
  { key: "memory", label: "Memory" },
  { key: "interfaces", label: "Interfaces" },
  { key: "health", label: "Health" },
  { key: "latency", label: "Ping" },
  { key: "availability", label: "Availability" },
  { key: "olt-status", label: "OLT Status" },
  { key: "olt", label: "OLT" },
  { key: "redaman-pelanggan", label: "Redaman Pelanggan" },
  { key: "other", label: "Other" },
] as const

export function sectionFor(group: string): string {
  if (group === "interface-health") return "interfaces"
  return sensorSections.some((section) => section.key === group)
    ? group
    : "other"
}

// Row labels for a metric's category, kept out of the templates so a vendor can
// reuse the same category with its own wording later.
export const categoryNames: Record<string, string> = {
  traffic: "Traffic",
  errors: "Errors",
  power: "Optical",
  temperature: "Temperature",
  health: "Optical",
}

export const categoryRank = [
  "traffic",
  "errors",
  "power",
  "temperature",
  "health",
]

// Fallback category for interface-health metrics when the template names none.
export const interfaceHealthCategory = "health"

export const statusText = {
  up: "Up",
  down: "Down",
  warning: "Warning",
  stale: "Stale",
  unknown: "No Data",
} as const
