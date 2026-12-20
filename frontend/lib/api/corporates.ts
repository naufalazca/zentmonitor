import { get, send } from "./client"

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
