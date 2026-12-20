import { get, send, sendRaw, saveBlob } from "./client"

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

// fetchIncidents returns incidents overlapping the same range as availability.
export async function fetchIncidents(
  params: { from: string; to: string }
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
