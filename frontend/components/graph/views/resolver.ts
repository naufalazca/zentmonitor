import { genericViews } from "./template/generic.ts"
import { mikrotikViews } from "./template/mikrotik.ts"
import { oltViews } from "./template/olt.ts"
import type { MetricView, MetricViewTemplate } from "./types.ts"

// Per-vendor templates. `olt` has no vendor field on the device (it is a
// script target), but its metric names are unique, so it is always layered in.
const templates: MetricViewTemplate[] = [
  { vendor: "generic", views: genericViews },
  { vendor: "olt", views: oltViews },
  { vendor: "mikrotik", views: mikrotikViews },
]

const byVendor = new Map(templates.map((t) => [t.vendor, t.views]))

// Fallback for metrics with no template entry (dynamic gauge-table rows such as
// "sfp-temperature"). Infers a unit from the name so unknown metrics still get
// a sane axis; the value formatter is chosen by the same unit downstream.
function inferUnit(name: string, display = ""): string {
  const text = `${name} ${display}`
  if (/state|status/i.test(text)) return ""
  if (/fan|rpm/i.test(text)) return "rpm"
  if (/%|pct/i.test(text)) return "%"
  if (/temp/i.test(text)) return "°C"
  if (/optical|power|dbm/i.test(text)) return "dBm"
  if (/uptime/i.test(text)) return "s"
  if (/latency|jitter|rtt/i.test(text)) return "ms"
  if (/error/i.test(text)) return "/s"
  if (/octet|byte|speed|traffic/i.test(text)) return "bps"
  return ""
}

export type ResolverOptions = {
  // Device config.vendor (e.g. "mikrotik").
  vendor?: string
  // Per-device template override from config.sensor_template. Wins over vendor.
  override?: Record<string, Partial<MetricView>>
}

export type MetricResolver = {
  resolve: (name: string, group?: string, display?: string) => MetricView
  hidden: Set<string>
}

// createMetricResolver layers templates for one device:
//   generic → olt → vendor → device override
// A metric's `merge` follows the same layering, so a device can belong to a
// shared sensor row (ping, board temperature) without any consumer knowing the
// metric name.
// Every known template, merged by metric name. Vendor names are disjoint
// (mtxr* vs olt_*), so an untyped caller still sees the right unit/category for
// any metric it is handed. Device vendor/override layers on top.
const allViews: Record<string, Partial<MetricView>> = Object.assign(
  {},
  genericViews,
  oltViews,
  mikrotikViews
)

export function createMetricResolver(opts: ResolverOptions = {}): MetricResolver {
  const deviceViews = opts.vendor ? byVendor.get(opts.vendor) : undefined
  const override = opts.override ?? {}

  const resolve = (name: string, group?: string, display?: string): MetricView => {
    const base: MetricView = {
      name,
      kind: "trend",
      unit: inferUnit(name, display),
      // PRTG-style: error counters are packet counts (right axis), everything
      // else that is charted is a rate (left axis).
      axis: /error/i.test(name) ? "count" : "rate",
    }
    const layers = [
      allViews[name],
      deviceViews?.[name],
      override[name],
    ].filter(Boolean) as Partial<MetricView>[]
    const merged = Object.assign({ name }, base, ...layers) as MetricView
    if (merged.section === undefined) {
      merged.section = group === "interface-health" ? "interfaces" : group
    }
    if (merged.seriesKey === undefined) merged.seriesKey = "none"
    // formatWithUnit always flips dBm back (it plots inverted from a 0
    // baseline), so every dBm metric must be inverted — including one whose
    // template only names the unit. Keeps the old unit-based rule.
    if (merged.unit === "dBm") merged.invert = true
    return merged
  }

  const hidden = new Set<string>()
  for (const [name, view] of Object.entries(allViews))
    if (view.kind === "hidden") hidden.add(name)
  // A device override can hide or un-hide a metric.
  for (const [name, view] of Object.entries(override))
    if (view.kind === "hidden") hidden.add(name)
    else hidden.delete(name)

  return { resolve, hidden }
}

// Shared default resolver for call sites that have no device context (tests,
// stateless helpers). Device-aware call sites build their own.
export const defaultResolver = createMetricResolver()
