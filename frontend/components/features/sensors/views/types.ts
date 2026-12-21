// A MetricView is the presentation template for one metric name: everything the
// UI needs to know about a metric that is NOT its value. The backend owns the
// catalog (group, display, merge); this layer adds how a metric renders, so a
// vendor or a single device can change its presentation without touching the
// other devices' graph/card code.
//
// Resolution order (resolver.ts): generic default → vendor template → device
// override. A template file never calls another template file; it only lists
// overrides for the metric names it owns.
export type MetricKind =
  | "trend" // plot a line over time (default)
  | "state" // binary/word state, renders as a pill or state card
  | "scalar" // one current number, renders as a stat card
  | "capacity" // used/total byte volume, renders as a fill bar
  | "volume" // scalar keep-bytes with a sparkline
  | "link" // interface up/down + speed, folded into the traffic row
  | "hidden" // polled but never rendered on the sensor board

export type MetricCategory =
  | "traffic"
  | "errors"
  | "power"
  | "temperature"
  | "latency"
  | "health"

export type SeriesKey = "ifIndex" | "name" | "pon" | "none"

export type MetricView = {
  name: string
  // Fallback display label when the API row carries no `display`. The backend
  // already sends one; this covers callers with raw stored metric names.
  label?: string
  kind?: MetricKind
  // Section the sensor board files this metric under. Defaults to the backend
  // group.
  section?: string
  // Sub-heading inside the section (e.g. a port name, an OLT ONU).
  category?: MetricCategory
  unit?: string
  // How a metric's samples become series identity. "none" = one series.
  seriesKey?: SeriesKey
  // Merge this metric into a shared sensor row. Replaces the backend's
  // metricSensors map on the display side.
  // anyUp: row is up if any merged line is OK (PSU 1 or 2 alone keeps it up).
  merge?: { id: string; label: string; line: string; anyUp?: boolean }
  // Ascending cut-offs; >= warn → warning, >= bad → down.
  thresholds?: { warn: number; bad: number }
  // Value presentation. "bps" | "dBm" | "uptime" | "%" | "bytes" | "ms" | "rpm"
  format?: string
  // raw counters are diffed to a per-second rate before plotting.
  counter?: boolean
  axis?: "rate" | "count"
  // Plotted inverted (negative dBm rises from a 0 baseline).
  invert?: boolean
  // Multiply the raw sample before plotting (sysUpTime TimeTicks → seconds).
  scale?: number
  // Traffic direction, for the ↓/↑ arrow and its color on the sensor row.
  direction?: "down" | "up"
  // Short line label inside a combined sensor row ("RX", "TX"); defaults to the
  // template label.
  line?: string
  // Up/down flag series (1 = up) → sets the row's status.
  stateTrue?: "up" | "down"
  // Among several link-speed metrics, this one wins (ifHighSpeed over ifSpeed).
  preferred?: boolean
  // Render as a stat card instead of a chart line (latency/jitter/loss read
  // better as one number with a threshold than as overlapping lines).
  card?: boolean
  // Still fetch this metric even though it is hidden from the board (sysUpTime
  // feeds the Availability row; icmp.up feeds the outage bands).
  fetch?: boolean
}

// A template is a list of MetricView entries. `vendor` tags where it came from;
// `generic` is the fallback set applied to every metric not named here.
export type MetricViewTemplate = {
  vendor: string
  views: Record<string, MetricView>
}
