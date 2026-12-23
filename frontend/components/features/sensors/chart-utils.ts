import type { Metric } from "@/lib/api"
import type { MetricResolver } from "./views/resolver.ts"
import {
  defaultResolver,
  type Chart,
  type DownSpan,
  type Series,
} from "./chart-types.ts"

// Fallback label when a raw row carries no `display`. The template owns it
// (generic.ts), so "Download"/"Upload" no longer lives in a second map.
export function displayName(metric: Metric) {
  return (
    metric.display ||
    defaultResolver.resolve(metric.metric, undefined, metric.display).label ||
    metric.metric
  )
}

function seriesName(metric: Metric) {
  const labels = metric.labels ?? {}
  if (labels.onu_name !== undefined) {
    const pon =
      labels.pon_id !== undefined && labels.pon_id !== ""
        ? `PON ${String(labels.pon_id)}`
        : ""
    const onu =
      labels.onu_id !== undefined && labels.onu_id !== ""
        ? `ONU ${String(labels.onu_id)}`
        : ""
    return [pon, onu, labels.onu_name]
      .filter((part) => part !== "")
      .map(String)
      .join(" · ")
  }
  const name =
    typeof labels.name === "string"
      ? labels.name
      : labels.pon_id !== undefined
        ? `PON ${String(labels.pon_id)}`
        : labels.ifIndex !== undefined
          ? `Interface ${String(labels.ifIndex)}`
          : ""
  return name ? `${displayName(metric)} · ${name}` : displayName(metric)
}

export function ratePoints(metrics: Metric[], resolver: MetricResolver) {
  const bySeries = new Map<string, Metric[]>()
  for (const point of metrics) {
    const id = String(point.labels?.ifIndex ?? "")
    const key = `${point.metric}|${id}`
    const series = bySeries.get(key)
    if (series) series.push(point)
    else bySeries.set(key, [point])
  }
  return [...bySeries.values()].flatMap((series) => {
    const sorted = [...series].sort(
      (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
    )
    // Octets arrive already converted to bps; only templates flagged `counter`
    // (error counters) are diffed here.
    if (!sorted.length || !resolver.resolve(sorted[0].metric).counter)
      return sorted
    // A counter has no rate until two advancing samples exist. Drop the first
    // sample (and resets, where the previous value is gone) instead of plotting
    // a fabricated 0 or a rate measured from zero.
    return sorted.slice(1).flatMap((point, index) => {
      const prev = sorted[index]
      if (point.value < prev.value) return []
      const seconds = (Date.parse(point.ts) - Date.parse(prev.ts)) / 1000
      if (seconds <= 0) return []
      return [
        { ...point, value: (point.value - prev.value) / seconds },
      ]
    })
  })
}

// makeChart builds the plot-ready Chart from raw metric points. Each series is
// keyed by its backend seriesIdentityExpr so min/avg/max from /api/metrics line
// up: ifIndex, then pon_id|onu_id|metric, then a named gauge's name.
export function makeChart(
  metrics: Metric[],
  resolver: MetricResolver = defaultResolver
): Chart {
  const keys = new Map<string, Series>()
  const data = new Map<number, Record<string, number>>()
  for (const point of ratePoints(metrics, resolver).sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
  )) {
    const view = resolver.resolve(point.metric, undefined, point.display)
    const labels = point.labels ?? {}
    const identity =
      labels.ifIndex !== undefined
        ? String(labels.ifIndex)
        : labels.pon_id !== undefined
          ? `${String(labels.pon_id)}|${String(labels.onu_id ?? "")}|${point.metric}`
          : JSON.stringify(labels)
    const key = `${point.metric}|${identity}`
    // seriesId must match backend seriesIdentityExpr so min/avg/max line up:
    // ifIndex, then pon_id|onu_id|metric, then a named gauge's name.
    const seriesId =
      labels.ifIndex !== undefined
        ? String(labels.ifIndex)
        : labels.pon_id !== undefined
          ? `${String(labels.pon_id)}|${String(labels.onu_id ?? "")}|${point.metric}`
          : typeof labels.name === "string"
            ? labels.name
            : ""
    let series = keys.get(key)
    if (!series) {
      series = {
        key: `series_${keys.size}`,
        seriesId,
        metric: point.metric,
        label: seriesName(point),
        axis: view.axis ?? "rate",
        unit: view.unit ?? "",
        invert: view.invert,
        scale: view.scale,
        direction: view.direction,
      }
      keys.set(key, series)
    } else {
      // The label may improve over time (older rows stored the ONU model name,
      // newer ones the description). Keep the newest non-empty label and treat
      // both as one series so stale duplicates never linger in the legend.
      series.label = seriesName(point)
    }
    const timestamp = Date.parse(point.ts)
    let row = data.get(timestamp)
    if (!row) {
      row = { timestamp }
      data.set(timestamp, row)
    }
    // Template flags own the value transform: sysUpTime TimeTicks → seconds
    // (scale), dBm plotted inverted from a 0 baseline.
    const value = view.scale ? point.value * view.scale : point.value
    row[series.key] = view.invert ? -value : value
  }
  return { data: [...data.values()], series: [...keys.values()] }
}

// gapSpans finds stretches of the queried window with no sample at all. A gap
// is NOT an outage: the device answered ICMP but SNMP failed/was skipped, or
// the poller missed a round. Callers subtract downSpans (the red error band)
// before drawing these so "tidak ada data" never looks like "perangkat down".
export function gapSpans(
  timestamps: number[],
  range?: DownSpan,
  excluded: DownSpan[] = []
): DownSpan[] {
  const times = [...new Set(timestamps.filter(Number.isFinite))].sort(
    (a, b) => a - b
  )
  if (!times.length) return []
  const steps = times
    .slice(1)
    .map((time, i) => time - times[i])
    .filter((step) => step > 0)
    .sort((a, b) => a - b)
  const gapLimit = Math.max((steps[Math.floor(steps.length / 2)] ?? 0) * 3, 60_000)
  const spans: DownSpan[] = []
  for (let i = 1; i < times.length; i++)
    if (times[i] - times[i - 1] > gapLimit)
      spans.push({ from: times[i - 1], to: times[i] })
  if (range) {
    if (times[0] - range.from > gapLimit)
      spans.push({ from: range.from, to: times[0] })
    if (range.to - times[times.length - 1] > gapLimit)
      spans.push({ from: times[times.length - 1], to: range.to })
  }
  let out = range
    ? spans
        .map((span) => ({
          from: Math.max(span.from, range.from),
          to: Math.min(span.to, range.to),
        }))
        .filter((span) => span.to > span.from)
    : spans
  for (const cut of excluded) {
    const next: DownSpan[] = []
    for (const span of out) {
      if (cut.to <= span.from || cut.from >= span.to) {
        next.push(span)
        continue
      }
      if (cut.from > span.from) next.push({ from: span.from, to: cut.from })
      if (cut.to < span.to) next.push({ from: cut.to, to: span.to })
    }
    out = next
  }
  return out
}

// downSpans turns icmp.up=0 samples into spans. Only the state series is used:
// every other metric simply has no row while the device is down (the poller
// gates SNMP on a successful ping), so a gap alone cannot prove an outage — a
// slow poll or a dropped SNMP packet looks identical. icmp.up is written on
// every round whether or not the host answers, so it is the only honest source.
export function downSpans(points: Metric[], until?: number): DownSpan[] {
  const samples = points
    .filter((point) => point.metric === "icmp.up")
    .map((point) => ({ ts: Date.parse(point.ts), down: point.value === 0 }))
    .filter((sample) => Number.isFinite(sample.ts))
    .sort((a, b) => a.ts - b.ts)
  // A still-ongoing outage has no "next sample came back up". Extend it to the
  // end of the queried range, otherwise the band collapses to a zero-width tick
  // at exactly the moment the operator is looking at.
  const rangeEnd = samples.reduce(
    (max, sample) => (sample.ts > max ? sample.ts : max),
    until !== undefined && Number.isFinite(until)
      ? until
      : samples.length
        ? samples[samples.length - 1].ts
        : 0
  )
  const spans: DownSpan[] = []
  for (let i = 0; i < samples.length; i++) {
    if (!samples[i].down) continue
    // Extend to the next sample that came back up, so the band covers the
    // whole interval rather than collapsing to a zero-width tick.
    const next = samples[i + 1]?.ts ?? rangeEnd
    const last = spans[spans.length - 1]
    if (last && samples[i].ts <= last.to) last.to = Math.max(last.to, next)
    else spans.push({ from: samples[i].ts, to: next })
  }
  return spans
}

export function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(value)
}

export function formatDateTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(value)
}

// A sample older than the freshness window is reported as stale instead of
// being passed off as the device's current state.
export function freshnessLabel(ts: string | undefined, staleAfterMs: number) {
  if (!ts) return null
  const time = Date.parse(ts)
  if (!Number.isFinite(time)) return null
  const stale = Date.now() - time > staleAfterMs
  return `${stale ? "Data lama · " : "Diperbarui "}${formatDateTime(time)}`
}

// Tooltip wants a fully unambiguous label: date, 24-hour clock, and the zone.
// Pin both to the monitoring locale (WIB, GMT+7) instead of the browser's, so a
// reader in another zone still sees the time the device actually recorded.
const tooltipDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Jakarta",
})

export function formatTooltipTime(value: number) {
  return `${tooltipDate.format(value)} (GMT+7)`
}

export function formatValue(value: number, unit = "") {
  // rpm is a plain count — "5 k rpm" reads wrong, so keep the integer whole.
  if (unit === "rpm") return `${Math.round(value).toLocaleString("en-US")}`
  // Seconds are a clock reading, not a magnitude: "560 M s" is meaningless.
  // Days+hours is what an operator reads off sysUpTime.
  if (unit === "s") {
    const total = Math.max(0, Math.round(value))
    const days = Math.floor(total / 86400)
    const hours = Math.floor((total % 86400) / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    if (days) return `${days} hari ${hours} jam`
    if (hours) return `${hours} jam ${minutes} mnt`
    return `${minutes} mnt`
  }
  const units = ["", "k", "M", "G", "T"]
  let scaled = Math.abs(value)
  let idx = 0
  while (scaled >= 1000 && idx < units.length - 1) {
    scaled /= 1000
    idx++
  }
  const text = scaled
    .toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
  return `${value < 0 ? "-" : ""}${text} ${units[idx]}`.trim()
}

export function formatBytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let scaled = Math.abs(value)
  let unit = 0
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024
    unit++
  }
  const text = scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)
  return `${value < 0 ? "-" : ""}${text} ${units[unit]}`
}

// groupBy buckets points under a caller-chosen key; returning null drops the
// point. Keeps every group component's shaping logic to a one-liner.
export function groupBy(
  points: Metric[],
  key: (point: Metric) => string | null
) {
  const grouped = new Map<string, Metric[]>()
  for (const point of points) {
    const k = key(point)
    if (k === null) continue
    grouped.set(k, [...(grouped.get(k) ?? []), point])
  }
  return grouped
}

// Format a value for the unit on its own series, so a traffic+error chart shows
// bps and /s per row instead of forcing one group-wide format.
export function formatWithUnit(value: number, unit: string) {
  // dBm series are plotted inverted (see makeChart) so they rise from a 0
  // baseline; flip back to the real negative dBm for the tooltip.
  if (unit === "dBm") return `${(-value).toFixed(2)} dBm`
  if (unit === "°C") return `${value.toFixed(1)} °C`
  if (unit === "rpm") return `${formatValue(value, "rpm")} rpm`
  if (unit === "%") return `${formatValue(value)}%`
  if (unit === "ms") return `${formatValue(value)} ms`
  if (unit === "/s") return `${formatValue(value)}/s`
  if (unit === "bps") return `${formatValue(value)}bps`
  // Pass the unit through: "s" (uptime) must not be k/M/G-scaled.
  return formatValue(value, unit)
}
