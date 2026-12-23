import type { SeriesStat } from "@/lib/api"
import { createMetricResolver } from "./views/resolver.ts"

// Presentation rules live in the MetricView templates (./views). A caller that
// has a device context passes its own resolver; everything else falls back to
// the generic template set. No metric name is special-cased below.
export const defaultResolver = createMetricResolver()

// Housekeeping metrics hidden from every board. Derived from the templates so
// "hidden" is one concept, not a second list to keep in sync.
export const hiddenMetrics = createMetricResolver().hidden

export type Axis = "rate" | "count"
export type Series = {
  key: string
  // seriesId mirrors the backend's series identity (ifIndex / pon_id·onu_id /
  // label set) so min/avg/max from /api/metrics can be matched to this line.
  seriesId: string
  metric: string
  label: string
  axis: Axis
  unit: string
  // Value transform from the template, carried on the series so the stats row
  // and peak callout can undo it without re-resolving by metric name.
  invert?: boolean
  scale?: number
  // Traffic direction from the template (download/upload color cue).
  direction?: "down" | "up"
}
// stats is optional per chart so a single grid can mix devices whose series ids
// would otherwise collide when matched against one shared stats array.
// subtitle names the owning device so a merged multi-device grid still says
// which device a chart belongs to.
export type ChartSpec = {
  name: string
  chart: Chart
  stats?: SeriesStat[]
  subtitle?: string
  // Spans where the device answered no ping, in epoch ms. A missing sample is
  // NOT a zero: plotted as 0 the gap reads as "idle link", and for an inverted
  // dBm series (0 plotted at the top) a dead SFP would read as a perfect
  // signal. The line stops at the gap and the band names the outage instead.
  down?: DownSpan[]
  // The queried window, epoch ms. Without it the X axis is framed by the samples
  // that exist, so the stretch before a device was added is cropped away and a
  // two-hour-old device reads as one with long history.
  range?: DownSpan
  // targets.created_at, epoch ms. Everything left of it is "not collected yet",
  // not an outage, so it gets a grey band instead of the red one.
  notBefore?: number
}

export type Chart = { data: Record<string, number>[]; series: Series[] }

export type DownSpan = { from: number; to: number }
