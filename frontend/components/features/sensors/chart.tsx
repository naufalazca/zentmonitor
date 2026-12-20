"use client"

// Public entry point for `@/components/features/sensors/chart`.
// Split into cohesive modules for readability; all exported symbols/types are
// re-exported here unchanged so external importers need no edits.

export {
  defaultResolver,
  hiddenMetrics,
  type Chart,
  type ChartSpec,
  type DownSpan,
  type Series,
  type Axis,
} from "./chart-types"
export { type MetricResolver } from "./views/resolver"
export {
  makeChart,
  downSpans,
  displayName,
  formatDateTime,
  formatBytes,
  formatTooltipTime,
  formatValue,
  formatWithUnit,
  freshnessLabel,
  groupBy,
} from "./chart-utils"
export { buildChartSpecs, toCharts } from "./chart-specs"
export { ChartGrid } from "./chart-grid"
export { ChartCard } from "./chart-card"
export { ChartTooltip } from "./chart-tooltip"
export { tickStyle } from "./chart-axes"
