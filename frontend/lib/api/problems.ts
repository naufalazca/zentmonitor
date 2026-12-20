import { get } from "./client"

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
