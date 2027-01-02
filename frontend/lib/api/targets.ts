import { get, send } from "./client"

export type TargetKind = "icmp" | "snmp" | "script"

export type TargetConfig = {
  host?: string
  count?: number
  size?: number
  version?: "1" | "2c" | string
  community?: string
  groups?: string[]
  interfaces?: string[]
  interface_labels?: Record<string, string>
  vendor?: string
  profile?: string
  // Per-device MetricView overrides (keyed by metric name). Layers on top of the
  // vendor template so one device's presentation never touches another's.
  sensor_template?: Record<string, Record<string, unknown>>
  path?: string
  args?: string[]
  env?: Record<string, string>
  credential_id?: string
  [key: string]: unknown
}

export type Target = {
  id: string
  name: string
  kind: TargetKind
  config?: TargetConfig
  interval_seconds: number
  timeout_seconds: number
  enabled: boolean
  corporate_id?: string | null
  vendor_id?: string | null
  circuit_id?: string | null
  // Per-device SLA target override; null/absent means the global target applies.
  sla_target_pct?: number | null
  created_at: string
  // Script targets: host of the referenced OLT credential (polled via env).
  credential_host?: string
  // IP ownership + country resolved from the local IPinfo Lite database. Null
  // when the host is a hostname or the database was unavailable.
  ip_asn?: string | null
  as_name?: string | null
  as_domain?: string | null
  country_code?: string | null
  country?: string | null
}

export type DeviceInput = Pick<
  Target,
  | "name"
  | "kind"
  | "config"
  | "interval_seconds"
  | "timeout_seconds"
  | "enabled"
> & {
  corporate_id?: string | null
  vendor_id?: string | null
  circuit_id?: string | null
  // nil = unchanged, 0 = clear the override, otherwise the target percentage.
  sla_target_pct?: number | null
}

export type DeviceStatus = "up" | "down" | "unknown"
export type Device = Target & {
  status: DeviceStatus
  lastSeen: string | null
}

export type UpdateTargetResult = {
  target: Target
  warnings?: string[] | null
}

export async function fetchTargets(): Promise<Target[]> {
  const body = await get<unknown>("/api/targets")
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as Target[]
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
  // Interface names ride along as a metrics label; harvest them here so the
  // edit dialog can show descriptions even when config.interface_labels is
  // absent (legacy devices) without an extra request.
  const namesByTarget = new Map<string, Record<string, string>>()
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

    const labels = metric.labels
    if (labels && typeof labels === "object") {
      const ifIndex = labels.ifIndex
      const name = labels.name
      if (typeof ifIndex === "string" && typeof name === "string" && name) {
        const bag = namesByTarget.get(metric.target_id) ?? {}
        bag[ifIndex] = name
        namesByTarget.set(metric.target_id, bag)
      }
    }
  }

  return targets.map((target) => {
    if (!target || typeof target !== "object")
      throw new Error("Invalid target response")
    const status = latest.get(target.id)
    const harvested = namesByTarget.get(target.id)
    const config = target.config as TargetConfig | undefined
    const interfaceLabels =
      harvested || config?.interface_labels
        ? { ...harvested, ...(config?.interface_labels ?? {}) }
        : undefined
    return {
      ...target,
      config: interfaceLabels
        ? { ...config, interface_labels: interfaceLabels }
        : config,
      status: status?.status ?? "unknown",
      lastSeen: status?.lastSeen ?? null,
    }
  }) as Device[]
}

export async function createDevice(input: DeviceInput): Promise<Target> {
  return send<Target>("POST", "/api/targets", input)
}

export async function updateDevice(
  id: string,
  input: DeviceInput,
  options?: { confirmRemovedInterfaces?: string[] }
): Promise<UpdateTargetResult> {
  return send<UpdateTargetResult>(
    "PUT",
    `/api/targets/${encodeURIComponent(id)}`,
    {
      ...input,
      ...(options?.confirmRemovedInterfaces
        ? { confirm_removed_interfaces: options.confirmRemovedInterfaces }
        : {}),
    }
  )
}

export async function deleteDevice(id: string): Promise<void> {
  await send<unknown>("DELETE", `/api/targets/${encodeURIComponent(id)}`)
}
