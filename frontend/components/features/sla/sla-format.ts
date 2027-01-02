import type { AvailabilityDay } from "@/lib/api"
import type { SLAStatus } from "@/lib/api"

export function formatDuration(seconds: number): string {
  const sec = Math.max(0, Math.round(seconds || 0))
  if (sec === 0) return "0 dtk"
  const days = Math.floor(sec / 86400)
  const hours = Math.floor((sec % 86400) / 3600)
  const minutes = Math.floor((sec % 3600) / 60)
  const rest = sec % 60
  const parts: string[] = []
  if (days) parts.push(`${days} hari`)
  if (hours) parts.push(`${hours} jam`)
  if (minutes) parts.push(`${minutes} mnt`)
  if (!days && !hours && rest) parts.push(`${rest} dtk`)
  return parts.join(" ")
}

// Compact form for table cells: "3h 16j" / "12j 40m" / "34m".
export function formatDurationShort(seconds: number): string {
  const sec = Math.max(0, Math.round(seconds || 0))
  if (sec === 0) return "0 dtk"
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d) return `${d}h ${h}j`
  if (h) return `${h}j ${m}m`
  if (m) return `${m}m`
  return `${sec} dtk`
}

export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—"
  return value.toLocaleString("id-ID", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

// Same bands the availability day strip uses, so a day cell means the same
// thing on both pages.
export function dayBand(day: AvailabilityDay): string {
  if (day.uptime_pct === null) return "bg-muted"
  const pct = day.uptime_pct
  if (pct < 40) return "bg-uptime-crit"
  if (pct < 80) return "bg-uptime-low"
  if (pct < 90) return "bg-uptime-mid"
  if (pct < 95) return "bg-uptime-good"
  return "bg-uptime-best"
}

export function dayTitle(day: AvailabilityDay): string {
  const uptime =
    day.uptime_pct === null
      ? "uptime belum tersedia"
      : `uptime ${formatPct(day.uptime_pct)}%`
  return `${day.date} · ${uptime} · cakupan ${day.coverage_pct.toFixed(1)}% · down ${formatDuration(day.down_seconds)}`
}

export function statusLabel(status: SLAStatus): string {
  if (status === "ok") return "Memenuhi"
  if (status === "breach") return "Melanggar"
  return "Tanpa data"
}

export const SOF_ORDER = [
  "uncategorized",
  "vendor",
  "kita",
  "pelanggan",
] as const

export type SoFKey = (typeof SOF_ORDER)[number]

export function sofLabel(key: SoFKey): string {
  if (key === "kita") return "Kita"
  if (key === "vendor") return "Vendor"
  if (key === "pelanggan") return "Pelanggan"
  return "Tanpa kategori"
}

// Colour per SoF, used for the stacked downtime bar. Pelanggan is the
// excluded bucket, so it renders faded (see includedSoF).
export function sofColor(key: SoFKey): string {
  if (key === "kita") return "var(--tone-sky)"
  if (key === "vendor") return "var(--tone-yellow)"
  if (key === "pelanggan") return "var(--tone-coral)"
  return "var(--muted-foreground)"
}

export function sofIncluded(key: SoFKey): boolean {
  return key !== "pelanggan"
}
