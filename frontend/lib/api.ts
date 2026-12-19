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
}

export type DiscoveryInterface = {
  index: string
  name?: string
  descr?: string
  type?: number
  speed?: number
  oper_status?: number
}

export type DiscoveryResult = {
  ok: boolean
  error?: string
  hint?: string
  groups?: string[]
  interfaces?: DiscoveryInterface[]
  vendor?: string
  profile?: string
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
  }[]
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

const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080"

export type Role = "superadmin" | "manager" | "client"

export type Session = {
  username: string
  role: Role
  corporateId: string | null
}

const AUTH_KEY = "zentmonitor:token"
const SESSION_KEY = "zentmonitor:session"
export const UNAUTHORIZED_EVENT = "zentmonitor:unauthorized"

export const ROLE_LABELS: Record<Role, string> = {
  superadmin: "Superadmin",
  manager: "Manager",
  client: "Client",
}

// "Remember me" stores auth in localStorage; otherwise sessionStorage.
function readAuth(key: string): string | null {
  return (
    window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key)
  )
}

function authHeader(): string | undefined {
  if (typeof window === "undefined") return undefined
  const token = readAuth(AUTH_KEY)
  return token ? `Bearer ${token}` : undefined
}

export function isLoggedIn(): boolean {
  return authHeader() !== undefined
}

// getSession reads the cached login result. The role here only drives which
// controls the UI shows; the Go API re-checks the JWT role on every request.
export function getSession(): Session | null {
  if (typeof window === "undefined") return null
  const raw = readAuth(SESSION_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as Session
  } catch {
    return null
  }
}

function clearAuth() {
  if (typeof window === "undefined") return
  window.localStorage.removeItem(AUTH_KEY)
  window.localStorage.removeItem(SESSION_KEY)
  window.sessionStorage.removeItem(AUTH_KEY)
  window.sessionStorage.removeItem(SESSION_KEY)
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
}

export async function login(
  username: string,
  password: string,
  remember = false
): Promise<Session> {
  const response = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
    cache: "no-store",
  })
  const parsed: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const object =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    const message =
      object && typeof object.error === "string"
        ? object.error
        : `Login gagal (${response.status})`
    throw new ApiError(message, response.status, object)
  }
  const body = parsed as {
    token: string
    username: string
    role: Role
    corporate_id: string | null
  }
  const session: Session = {
    username: body.username,
    role: body.role,
    corporateId: body.corporate_id ?? null,
  }
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(AUTH_KEY)
    window.localStorage.removeItem(SESSION_KEY)
    window.sessionStorage.removeItem(AUTH_KEY)
    window.sessionStorage.removeItem(SESSION_KEY)
    const store = remember ? window.localStorage : window.sessionStorage
    store.setItem(AUTH_KEY, body.token)
    store.setItem(SESSION_KEY, JSON.stringify(session))
  }
  return session
}

export function logout(): void {
  clearAuth()
}

export class ApiError extends Error {
  status: number
  body: Record<string, unknown> | null

  constructor(
    message: string,
    status: number,
    body: Record<string, unknown> | null
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.body = body
  }
}

async function send<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const response = await sendRaw(method, path, body)
  return (await response.json().catch(() => null)) as T
}

async function sendRaw(
  method: string,
  path: string,
  body?: unknown
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers["Content-Type"] = "application/json"
  const authorization = authHeader()
  if (authorization) headers["Authorization"] = authorization

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  })
  if (!response.ok) {
    const parsed: unknown = await response.json().catch(() => null)
    if (response.status === 401) clearAuth()
    const object =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    const message =
      object && typeof object.error === "string"
        ? object.error
        : `Request failed (${response.status})`
    throw new ApiError(message, response.status, object)
  }
  return response
}

async function get<T>(path: string): Promise<T> {
  return send<T>("GET", path)
}

export type MonitoringResponse = {
  status: "ok" | "degraded"
  timestamp: string
  server: {
    goroutines: number
    heap_alloc_mb: number
    in_flight: number
    total_requests: number
    uptime_seconds: number
  }
  requests: { per_second: number; error_rate: number }
  database: {
    reachable: boolean
    latency_ms: number
    timescaledb: boolean
    metrics_hypertable: boolean
    stats: {
      rows: number
      rows_approximate: boolean
      insert_rate: number
      total_bytes: number
      chunks: number
      compressed_chunks: number
      pg_memory_bytes: number
      has_pg_memory: boolean
      error?: string
    }
    error?: string
  }
  poller: {
    running: boolean
    workers: number
    last_poll_at: string | null
    interval_seconds: number
    healthy: boolean
  }
}

export async function fetchMonitoring(): Promise<MonitoringResponse> {
  return get<MonitoringResponse>("/api/monitoring")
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

// AvailabilitySummary is device-time: durations add across devices, so the
// aggregate is seconds of one device being up/down, not an average of percents.
export type AvailabilitySummary = {
  up_seconds: number
  down_seconds: number
  observed_seconds: number
  coverage_pct: number
  // Null when nothing was observed (no samples to judge downtime).
  downtime_pct: number | null
  // Complement of downtime_pct; computed by the backend for display.
  uptime_pct: number | null
}

export type AvailabilitySegment = {
  status: "down"
  // Local calendar day the span starts, already bucketed by the backend.
  date: string
  // UTC ISO-8601 bounds. Format in the browser's local zone for display.
  start: string
  end: string
  duration_seconds: number
  // The operator RFO recorded over this span, if any. Joined server-side.
  incident_id: string | null
  rfo: string
  // The span is still open at the report's end bound.
  ongoing: boolean
}

export type AvailabilityDay = {
  // Local YYYY-MM-DD.
  date: string
  up_seconds: number
  down_seconds: number
  // Null when coverage is below the "observed" threshold.
  uptime_pct: number | null
  coverage_pct: number
  status: "up" | "degraded" | "down" | "unknown"
  down_events: number
}

export type TargetAvailability = AvailabilitySummary & {
  target_id: string
  name: string
  host: string
  kind: TargetKind
  // Down/unknown spans only; up time stays in the summary. Empty when none.
  segments: AvailabilitySegment[]
  // One cell per local day in range, oldest first. Backend-computed.
  days: AvailabilityDay[]
  current_status: "up" | "down" | "unknown"
  // UTC ISO-8601 start of the current status run; null when unobserved.
  current_since: string | null
  current_seconds: number
}

export type AvailabilityReport = {
  from: string
  to: string
  // IANA zone the days were bucketed in.
  timezone: string
  range_seconds: number
  // Dense list of local dates covered, oldest first.
  days: string[]
  devices: TargetAvailability[]
  total: AvailabilitySummary
}

export type AvailabilityParams = {
  // ISO-8601 timestamps with offset, already converted to the browser's zone.
  from: string
  to: string
  // Browser IANA zone so backend day cells split at local midnight. Defaults
  // to the browser's own zone.
  tz?: string
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

// fetchAvailability returns the backend-computed downtime breakdown for a time
// range. All aggregation happens server-side; the UI only renders it.
export async function fetchAvailability(
  params: AvailabilityParams
): Promise<AvailabilityReport> {
  const query = new URLSearchParams({
    from: params.from,
    to: params.to,
    tz: params.tz ?? browserTimeZone(),
  })
  const body = await get<unknown>(
    `/api/metrics/availability?${query.toString()}`
  )
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { devices?: unknown }).devices)
  ) {
    throw new Error("Invalid API response")
  }
  return body as AvailabilityReport
}

// Incident is an operator-recorded outage (RFO) for one target.
// sof is the Segment of Fault: "kita" | "vendor" | "pelanggan", empty on
// older incidents. vendor_id snapshots the vendor at fault for sof="vendor".
export type Incident = {
  id: string
  target_id: string
  started_at: string
  ended_at: string | null
  rfo: string
  sof: string | null
  vendor_id: string | null
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

export type IncidentInput = {
  target_id: string
  started_at: string
  ended_at: string | null
  rfo: string
  sof?: string | null
  vendor_id?: string | null
}

// Vendor is a third party whose link may carry a monitored device.
export type Vendor = {
  id: string
  name: string
  created_at: string
  updated_at: string
}

export type VendorInput = { name: string }

export async function fetchVendors(): Promise<Vendor[]> {
  const body = await get<unknown>("/api/vendors")
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as Vendor[]
}

export async function createVendor(input: VendorInput): Promise<Vendor> {
  return send<Vendor>("POST", "/api/vendors", input)
}

export async function updateVendor(
  id: string,
  input: VendorInput
): Promise<Vendor> {
  return send<Vendor>(
    "PUT",
    `/api/vendors/${encodeURIComponent(id)}`,
    input
  )
}

export async function deleteVendor(id: string): Promise<void> {
  return send<void>(
    "DELETE",
    `/api/vendors/${encodeURIComponent(id)}`,
    undefined
  )
}

// fetchIncidents returns incidents overlapping the same range as availability.
export async function fetchIncidents(
  params: AvailabilityParams
): Promise<Incident[]> {
  const query = new URLSearchParams({ from: params.from, to: params.to })
  const body = await get<unknown>(`/api/incidents?${query.toString()}`)
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as Incident[]
}

export async function createIncident(input: IncidentInput): Promise<Incident> {
  return send<Incident>("POST", "/api/incidents", input)
}

export async function updateIncident(
  id: string,
  input: IncidentInput
): Promise<Incident> {
  return send<Incident>(
    "PUT",
    `/api/incidents/${encodeURIComponent(id)}`,
    input
  )
}

// downloadIncidentPdf fetches the RFO report as an authenticated blob and
// triggers a browser download. A plain <a href> cannot carry the bearer token,
// so the file is fetched here and saved from an object URL.
export async function downloadIncidentPdf(
  id: string,
  range?: { from: string; to: string }
): Promise<void> {
  // The server prints the report in this zone; without it a container with no
  // TZ renders UTC, which is a different wall clock than the page shows.
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""
  const params = new URLSearchParams()
  if (tz) params.set("tz", tz)
  if (range) {
    params.set("from", range.from)
    params.set("to", range.to)
  }
  const qs = params.toString()
  const query = qs ? `?${qs}` : ""
  const response = await sendRaw(
    "GET",
    `/api/incidents/${encodeURIComponent(id)}/pdf${query}`
  )
  await saveBlob(response, `rfo-${id}.pdf`)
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

// saveBlob reads the filename the server chose and saves the body from an
// object URL; shared by every PDF download.
async function saveBlob(response: Response, fallback: string): Promise<void> {
  const blob = await response.blob()
  const disposition = response.headers.get("Content-Disposition") ?? ""
  const match = /filename="?([^"]+)"?/.exec(disposition)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = match?.[1] ?? fallback
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

// CompanySettings is the publisher identity printed on RFO reports. It is
// deployment config, not a per-customer record.
export type CompanySettings = {
  name: string
  logo_url: string
  has_logo: boolean
}

export async function fetchCompanySettings(): Promise<CompanySettings> {
  return get<CompanySettings>("/api/settings/company")
}

export async function uploadCompanyLogo(file: File): Promise<CompanySettings> {
  const form = new FormData()
  form.append("logo", file)
  const headers: Record<string, string> = {}
  const authorization = authHeader()
  if (authorization) headers["Authorization"] = authorization
  const response = await fetch(`${baseUrl}/api/settings/logo`, {
    method: "POST",
    headers,
    body: form,
    cache: "no-store",
  })
  if (!response.ok) {
    const parsed: unknown = await response.json().catch(() => null)
    if (response.status === 401) clearAuth()
    const object =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    const message =
      object && typeof object.error === "string"
        ? object.error
        : `Upload gagal (${response.status})`
    throw new ApiError(message, response.status, object)
  }
  return (await response.json()) as CompanySettings
}

// companyLogoUrl is a plain URL: the logo route is unauthenticated so the
// login page can show it. Callers fall back on <img> error when no logo exists.
export function companyLogoUrl(): string {
  return `${baseUrl}/api/settings/logo`
}

export type MetricsResponse = {
  points: Metric[]
  // Interval the backend actually used, from X-Effective-Bucket-Seconds.
  // Undefined when the header is missing.
  bucketSeconds?: number
  stats: SeriesStat[]
}

// SeriesStat mirrors the backend per-series min/avg/max aggregate over raw rows.
export type SeriesStat = {
  metric: string
  series_id: string
  min: number
  max: number
  avg: number
  count: number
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

export async function discoverDevice(input: {
  host: string
  version: string
  community: string
  timeout_seconds: number
}): Promise<DiscoveryResult> {
  return send<DiscoveryResult>("POST", "/api/discover", {
    ...input,
    port: 161,
    profile: "",
  })
}

export async function createDevice(input: DeviceInput): Promise<Target> {
  return send<Target>("POST", "/api/targets", input)
}

export type UpdateTargetResult = {
  target: Target
  warnings?: string[] | null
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

export type Corporate = {
  id: string
  name: string
  created_at: string
}

export async function fetchCorporates(): Promise<Corporate[]> {
  const body = await get<unknown>("/api/corporates")
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as Corporate[]
}

export async function createCorporate(name: string): Promise<Corporate> {
  return send<Corporate>("POST", "/api/corporates", { name })
}

export async function updateCorporate(
  id: string,
  name: string
): Promise<Corporate> {
  return send<Corporate>("PUT", `/api/corporates/${encodeURIComponent(id)}`, {
    name,
  })
}

export async function deleteCorporate(id: string): Promise<void> {
  await send<unknown>("DELETE", `/api/corporates/${encodeURIComponent(id)}`)
}

export type User = {
  id: string
  username: string
  role: Role
  corporate_id: string | null
  created_at: string
}

export type UserInput = {
  username: string
  password?: string
  role: Role
  corporate_id: string | null
}

export async function fetchUsers(): Promise<User[]> {
  const body = await get<unknown>("/api/users")
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as User[]
}

export async function createUser(input: UserInput): Promise<User> {
  return send<User>("POST", "/api/users", input)
}

export async function deleteUser(id: string): Promise<void> {
  await send<unknown>("DELETE", `/api/users/${encodeURIComponent(id)}`)
}

export type OLTCredential = {
  id: string
  name: string
  kind: string
  host: string
  port: number
  username: string
  created_at: string
  updated_at: string
}

export type OLTCredentialInput = {
  name: string
  kind: string
  host: string
  port: number
  username: string
  password?: string
}

export async function fetchCredentials(): Promise<OLTCredential[]> {
  const body = await get<unknown>("/api/olt-credentials")
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as OLTCredential[]
}

export async function createCredential(
  input: OLTCredentialInput
): Promise<OLTCredential> {
  return send<OLTCredential>("POST", "/api/olt-credentials", input)
}

export async function updateCredential(
  id: string,
  input: OLTCredentialInput
): Promise<OLTCredential> {
  return send<OLTCredential>(
    "PUT",
    `/api/olt-credentials/${encodeURIComponent(id)}`,
    input
  )
}

export async function deleteCredential(id: string): Promise<void> {
  await send<unknown>(
    "DELETE",
    `/api/olt-credentials/${encodeURIComponent(id)}`
  )
}

// GraphWidgetDevice is one device's selection inside a multi-device widget.
// Each entry owns its own metrics and interfaces; range and bucket stay
// widget-wide on GraphWidgetConfig.
export type GraphWidgetDevice = {
  deviceId: string
  metrics: string[]
  // groups is the legacy bundle selection; kept optional so old rows still
  // typecheck and are migrated to metrics once the device's metrics load.
  groups?: string[]
  interfaces: string[]
}

export type GraphWidgetConfig = {
  devices: GraphWidgetDevice[]
  // Legacy single-device fields. Kept optional only so an old row types before
  // it is normalized; saves write the Devices list and drop these.
  deviceId?: string
  metrics?: string[]
  groups?: string[]
  interfaces?: string[]
  // Legacy: range used to be a per-widget choice. It is now page-wide and not
  // saved, so new saves omit it and old rows are ignored.
  rangeMs?: number
  // Legacy: the bucket used to be a per-widget choice. It is now derived
  // server-side from the range, so new saves omit it and old rows are ignored.
  bucketSeconds?: number
}

export type PageWidget = {
  id: string
  type: string
  config?: GraphWidgetConfig
}

export type PageLayout = {
  widgets: PageWidget[]
  updated_at?: string
}

export async function fetchPageLayout(
  page: string,
  userId?: string
): Promise<PageLayout> {
  const query = userId ? `?user_id=${encodeURIComponent(userId)}` : ""
  const body = await get<PageLayout>(
    `/api/page-layouts/${encodeURIComponent(page)}${query}`
  )
  if (!Array.isArray(body.widgets)) throw new Error("Invalid API response")
  return body
}

export async function savePageLayout(
  page: string,
  widgets: PageWidget[],
  userId?: string
): Promise<PageLayout> {
  const query = userId ? `?user_id=${encodeURIComponent(userId)}` : ""
  return send<PageLayout>(
    "PUT",
    `/api/page-layouts/${encodeURIComponent(page)}${query}`,
    { widgets }
  )
}

// fetchTargets is the raw target list; the availability page joins it onto
// /api/metrics/availability to get each device's corporate (group) name.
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

export type ProblemSource = "poller" | "app"
export type ProblemSeverity = "warning" | "error" | "critical"
export type ProblemStatusFilter = "open" | "resolved" | "all"

// One row of the problem-only log. `fingerprint` identifies the ongoing
// disturbance; `occurrences` counts how often it recurred until it resolved.
export type Problem = {
  id: string
  source: ProblemSource
  kind: string
  severity: ProblemSeverity
  fingerprint: string
  target_id: string | null
  target_name: string | null
  message: string
  detail: string
  occurrences: number
  first_seen: string
  last_seen: string
  resolved_at: string | null
}

export type ProblemPage = {
  items: Problem[]
  total: number
  limit: number
  offset: number
  open_poller: number
  open_app: number
}

export type ProblemParams = {
  source?: ProblemSource | ""
  severity?: ProblemSeverity | ""
  status?: ProblemStatusFilter
  limit?: number
  offset?: number
}

export async function fetchProblems(
  params: ProblemParams = {}
): Promise<ProblemPage> {
  const query = new URLSearchParams()
  if (params.source) query.set("source", params.source)
  if (params.severity) query.set("severity", params.severity)
  // Default to every status: a resolved problem stays in the log.
  query.set("status", params.status ?? "all")
  query.set("limit", String(params.limit ?? 25))
  query.set("offset", String(params.offset ?? 0))
  return get<ProblemPage>(`/api/problems?${query.toString()}`)
}

// IncidentAction is one operator-recorded step taken during an incident,
// optionally backed by an uploaded photo stored by the backend.
export type IncidentAction = {
  id: string
  incident_id: string
  action: string
  photo_key: string | null
  done_by: string | null
  done_by_name: string | null
  created_at: string
}

export async function fetchIncidentActions(
  incidentId: string
): Promise<IncidentAction[]> {
  return get<IncidentAction[]>(
    `/api/incidents/${encodeURIComponent(incidentId)}/actions`
  )
}

export async function createIncidentAction(
  incidentId: string,
  action: string
): Promise<IncidentAction> {
  return send<IncidentAction>(
    "POST",
    `/api/incidents/${encodeURIComponent(incidentId)}/actions`,
    { action }
  )
}

// deleteIncidentAction relies on sendRaw's error handling: the endpoint
// answers 204 with no body, so there is no JSON to parse afterwards.
export async function deleteIncidentAction(
  incidentId: string,
  actionId: string
): Promise<void> {
  await sendRaw(
    "DELETE",
    `/api/incidents/${encodeURIComponent(incidentId)}/actions/${encodeURIComponent(actionId)}`
  )
}

export async function uploadActionPhoto(
  incidentId: string,
  actionId: string,
  file: File
): Promise<IncidentAction> {
  const form = new FormData()
  form.append("photo", file)
  const headers: Record<string, string> = {}
  const authorization = authHeader()
  if (authorization) headers["Authorization"] = authorization
  const response = await fetch(
    `${baseUrl}/api/incidents/${encodeURIComponent(incidentId)}/actions/${encodeURIComponent(actionId)}/photo`,
    {
      method: "POST",
      headers,
      body: form,
      cache: "no-store",
    }
  )
  if (!response.ok) {
    const parsed: unknown = await response.json().catch(() => null)
    if (response.status === 401) clearAuth()
    const object =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    const message =
      object && typeof object.error === "string"
        ? object.error
        : `Upload gagal (${response.status})`
    throw new ApiError(message, response.status, object)
  }
  return (await response.json()) as IncidentAction
}

// fetchActionPhoto loads a photo through the authed proxy (a plain <img src>
// cannot carry the bearer token) and returns an object URL; the caller must
// URL.revokeObjectURL it.
export async function fetchActionPhoto(
  incidentId: string,
  actionId: string
): Promise<string> {
  const response = await sendRaw(
    "GET",
    `/api/incidents/${encodeURIComponent(incidentId)}/actions/${encodeURIComponent(actionId)}/photo`
  )
  return URL.createObjectURL(await response.blob())
}
