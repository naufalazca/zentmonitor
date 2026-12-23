import { get, sendRaw, saveBlob } from "./client"

export type Metric = {
  target_id: string
  metric: string
  value: number
  labels?: Record<string, unknown>
  ts: string
  display?: string
  display_value?: string
}

export type MetricGroup = {
  group: string
  label: string
  metrics: {
    name: string
    display: string
    // Set when several metrics collapse into one sensor row (Board Temperature
    // 1+2, PSU 1+2, the ping latency family). `sensor` is the shared identity;
    // `series` names the line inside it.
    sensor?: string
    sensor_label?: string
    series?: string
    // Newest sample the target ever stored for this metric; the sensor board
    // anchors its live window on the newest one when the device is silent.
    last_ts?: string
  }[]
}

export type MetricsResponse = {
  points: Metric[]
  // Interval the backend actually used, from X-Effective-Bucket-Seconds.
  // Undefined when the header is missing.
  bucketSeconds?: number
  stats: SeriesStat[]
}

// SeriesStat mirrors the backend per-series min/avg/max over every stored sample in the window.
export type SeriesStat = {
  metric: string
  series_id: string
  min: number
  max: number
  avg: number
  count: number
}

export async function fetchLatestMetrics(targetId: string): Promise<Metric[]> {
  const body = await get<unknown>(
    `/api/metrics/latest?target_id=${encodeURIComponent(targetId)}`
  )
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as Metric[]
}

export async function fetchAvailableMetrics(
  targetId: string
): Promise<MetricGroup[]> {
  const body = await get<unknown>(
    `/api/metrics/available?target_id=${encodeURIComponent(targetId)}`
  )
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as MetricGroup[]
}

export async function fetchMetrics(params: {
  targetId: string
  metric: string | string[]
  from: string
  to: string
  limit?: number
}): Promise<MetricsResponse> {
  const query = new URLSearchParams({
    target_id: params.targetId,
    metric: Array.isArray(params.metric)
      ? params.metric.join(",")
      : params.metric,
    from: params.from,
    to: params.to,
    limit: String(params.limit ?? 5000),
  })
  const response = await sendRaw("GET", `/api/metrics?${query.toString()}`)
  const body: unknown = await response.json().catch(() => null)
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { points?: unknown }).points)
  ) {
    throw new Error("Invalid API response")
  }
  const payload = body as { points: Metric[]; stats?: SeriesStat[] }
  const header = Number(response.headers.get("X-Effective-Bucket-Seconds"))
  return {
    points: payload.points,
    stats: Array.isArray(payload.stats) ? payload.stats : [],
    bucketSeconds: Number.isFinite(header) && header > 0 ? header : undefined,
  }
}

// downloadTrafficPdf exports interface usage over a range. The byte totals are
// integrated server-side from the stored bps samples, so the browser sends only
// the device, the window and the interfaces it has selected.
export async function downloadTrafficPdf(params: {
  targetId: string
  from: string
  to: string
  interfaces: string[]
}): Promise<void> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""
  const query = new URLSearchParams({
    target_id: params.targetId,
    from: params.from,
    to: params.to,
  })
  if (params.interfaces.length) query.set("interfaces", params.interfaces.join(","))
  if (tz) query.set("tz", tz)
  const response = await sendRaw("GET", `/api/metrics/traffic.pdf?${query}`)
  await saveBlob(response, "traffic.pdf")
}
