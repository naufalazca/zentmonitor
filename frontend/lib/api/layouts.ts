import { get, send } from "./client"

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
