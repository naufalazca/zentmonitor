export type TargetKind = "icmp" | "snmp" | "script"

export type Target = {
  id: string
  name: string
  kind: TargetKind
  config?: { host?: string }
  interval_seconds: number
  timeout_seconds: number
  enabled: boolean
  created_at: string
}

export type MetricGroup = {
  group: string
  label: string
  metrics: { name: string; display: string }[]
}

export type Metric = {
  target_id: string
  metric: string
  value: number
  labels?: Record<string, unknown>
  ts: string
  display?: string
  display_value?: string
}

export type DeviceStatus = "up" | "down" | "unknown"

export type Device = Target & {
  status: DeviceStatus
  lastSeen: string | null
}

const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8080"

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, { cache: "no-store" })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : `Request failed (${response.status})`
    throw new Error(message)
  }
  return body as T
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
}): Promise<Metric[]> {
  const query = new URLSearchParams({
    target_id: params.targetId,
    metric: Array.isArray(params.metric)
      ? params.metric.join(",")
      : params.metric,
    from: params.from,
    to: params.to,
    limit: String(params.limit ?? 5000),
  })
  const body = await get<unknown>(`/api/metrics?${query.toString()}`)
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as Metric[]
}

export async function fetchDevices(): Promise<Device[]> {
  const [targets, metrics] = await Promise.all([
    get<unknown>("/api/targets"),
    get<unknown>("/api/metrics/latest"),
  ])
  if (!Array.isArray(targets) || !Array.isArray(metrics)) {
    throw new Error("Invalid API response")
  }

  const latest = new Map<
    string,
    { status: DeviceStatus; lastSeen: string | null }
  >()
  for (const metric of metrics) {
    if (
      !metric ||
      typeof metric !== "object" ||
      typeof metric.target_id !== "string" ||
      typeof metric.ts !== "string"
    )
      continue
    const current = latest.get(metric.target_id) ?? {
      status: "unknown" as DeviceStatus,
      lastSeen: null,
    }
    const timestamp = new Date(metric.ts).getTime()
    if (!current.lastSeen || timestamp > new Date(current.lastSeen).getTime()) {
      current.lastSeen = metric.ts
    }
    if (metric.metric === "icmp.up") {
      current.status = metric.value === 1 ? "up" : "down"
    }
    latest.set(metric.target_id, current)
  }

  return targets.map((target) => {
    if (!target || typeof target !== "object")
      throw new Error("Invalid target response")
    const status = latest.get(target.id)
    return {
      ...target,
      status: status?.status ?? "unknown",
      lastSeen: status?.lastSeen ?? null,
    }
  }) as Device[]
}
