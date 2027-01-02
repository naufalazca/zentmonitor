import { ApiError, authHeader, baseUrl, clearAuth, get, send } from "./client"

// SLASettings controls which Segment of Fault (SoF) categories count as SLA
// downtime in availability calculations.
export type SLASettings = {
  count_kita: boolean
  count_vendor: boolean
  count_pelanggan: boolean
  count_unclassified: boolean
  // Global SLA target (uptime percentage); devices with sla_target_pct set
  // override it.
  target_pct: number
  // Observed-time threshold under which a period is "tanpa data" instead of
  // an SLA percentage.
  min_coverage_pct: number
}

export async function fetchSLASettings(): Promise<SLASettings> {
  return get<SLASettings>("/api/settings/sla")
}

export async function updateSLASettings(
  settings: SLASettings
): Promise<SLASettings> {
  return send<SLASettings>("PUT", "/api/settings/sla", settings)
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
