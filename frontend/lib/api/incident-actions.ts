import { ApiError, authHeader, baseUrl, clearAuth, get, send, sendRaw } from "./client"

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
