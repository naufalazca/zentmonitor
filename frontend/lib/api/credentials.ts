import { get, send } from "./client"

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
