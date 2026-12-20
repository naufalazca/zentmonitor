import { get, send } from "./client"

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
