import { get } from "./client"

export type FlowASUsage = {
  asn: string
  as_name: string
  country_code: string
  download_bytes: number
  upload_bytes: number
  total_bytes: number
  download_packets: number
  upload_packets: number
  flows: number
  download_mbps: number
  upload_mbps: number
  download_p95_mbps: number
  upload_p95_mbps: number
}

export type FlowSummary = {
  download_bytes: number
  upload_bytes: number
  total_bytes: number
  download_mbps: number
  upload_mbps: number
  download_p95_mbps: number
  upload_p95_mbps: number
}

export type FlowASUsageResult = {
  rows: FlowASUsage[]
  summary: FlowSummary
}

export async function fetchFlowASUsage(
  params: {
    from?: string
    to?: string
    limit?: number
    target_id?: string
  } = {}
): Promise<FlowASUsageResult> {
  const query = new URLSearchParams()
  if (params.from) query.set("from", params.from)
  if (params.to) query.set("to", params.to)
  if (params.limit) query.set("limit", String(params.limit))
  if (params.target_id) query.set("target_id", params.target_id)
  const suffix = query.toString() ? `?${query.toString()}` : ""
  const body = await get<{ rows?: unknown; summary?: unknown }>(
    `/api/flows/as${suffix}`
  )
  if (!body || !Array.isArray(body.rows) || !body.summary) {
    throw new Error("Invalid API response")
  }
  return {
    rows: body.rows as FlowASUsage[],
    summary: body.summary as FlowSummary,
  }
}

export type FlowASIPUsage = {
  ip: string
  download_bytes: number
  upload_bytes: number
  total_bytes: number
  download_packets: number
  upload_packets: number
  flows: number
}

export async function fetchFlowASIPUsage(params: {
  asn: string
  from?: string
  to?: string
  limit?: number
  target_id?: string
}): Promise<FlowASIPUsage[]> {
  const query = new URLSearchParams({ asn: params.asn })
  if (params.from) query.set("from", params.from)
  if (params.to) query.set("to", params.to)
  if (params.limit) query.set("limit", String(params.limit))
  if (params.target_id) query.set("target_id", params.target_id)
  const body = await get<{ rows?: unknown }>(
    `/api/flows/as/ips?${query.toString()}`
  )
  if (!body || !Array.isArray(body.rows))
    throw new Error("Invalid API response")
  return body.rows as FlowASIPUsage[]
}

// fetchFlowTargets lists device IDs that have exported NetFlow data recently.
export async function fetchFlowTargets(): Promise<string[]> {
  const body = await get<{ target_ids?: unknown }>("/api/flows/targets")
  if (!body || !Array.isArray(body.target_ids)) {
    throw new Error("Invalid API response")
  }
  return body.target_ids as string[]
}
