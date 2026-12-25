export type DatePreset = "today" | "7d" | "30d" | "custom"

export type IncidentStatusFilter = "all" | "ongoing" | "no-rfo" | "recovered"

const LOOKBACK_DAYS = 14
const MAX_REQUEST_DAYS = 31

export function todayLocalInput(): string {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}

export function offsetLocalDate(daysAgo: number): string {
  const now = new Date()
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - daysAgo
  )
  const offset = target.getTimezoneOffset() * 60000
  return new Date(target.getTime() - offset).toISOString().slice(0, 10)
}

export function matchDatePreset(
  startDate: string,
  endDate: string
): DatePreset {
  const today = todayLocalInput()
  if (endDate !== today) return "custom"
  if (startDate === today) return "today"
  if (startDate === offsetLocalDate(6)) return "7d"
  if (startDate === offsetLocalDate(29)) return "30d"
  return "custom"
}

// ISO timestamp for local midnight `days` after the given YYYY-MM-DD date.
export function localDayBoundary(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(year, month - 1, day + days, 0, 0, 0, 0).toISOString()
}

// The availability API clips spans to the requested range, so an outage that
// began before the selected start would read as starting at its midnight. Ask
// for extra days before the range so the real start survives; the backend caps
// a request at 32 days, so the lookback shrinks as the selected range grows.
export function lookbackDays(startDate: string, endDate: string): number {
  const span = Math.round(
    (new Date(localDayBoundary(endDate, 1)).getTime() -
      new Date(localDayBoundary(startDate, 0)).getTime()) /
      86_400_000
  )
  return Math.max(0, Math.min(LOOKBACK_DAYS, MAX_REQUEST_DAYS - span))
}

export function formatWindow(value: string): string {
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function formatDuration(seconds: number): string {
  const totalMinutes = Math.max(0, Math.round(seconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0 ? `${hours}j ${minutes}m` : `${minutes}m`
}

export function spanDurationSeconds(
  startedAt: string,
  endedAt: string | null
): number {
  const start = new Date(startedAt).getTime()
  const end = endedAt ? new Date(endedAt).getTime() : Date.now()
  return Math.max(0, Math.round((end - start) / 1000))
}

export function sofLabel(
  sof: string | null | undefined,
  vendorName?: string
): string | null {
  if (sof === "kita") return "Kita"
  if (sof === "pelanggan") return "Pelanggan"
  if (sof === "vendor") return vendorName ? `Vendor · ${vendorName}` : "Vendor"
  return null
}
