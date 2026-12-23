import { type Device } from "@/lib/api"

import { formatDateTime, formatTime, freshnessLabel } from "./chart-utils"
import { type Sensor } from "./sensor-types"

export type SensorVisualState = "up" | "down" | "warning" | "stale" | "unknown"

export function resolveSensorState(
  sensor: Sensor,
  staleAfterMs: number
): {
  state: SensorVisualState
  empty: boolean
  fresh: string | null
  stale: boolean
} {
  const empty = !sensor.ts
  const fresh = empty ? null : freshnessLabel(sensor.ts, staleAfterMs)
  const stale = Boolean(fresh?.startsWith("Data lama"))
  const state: SensorVisualState = empty
    ? "unknown"
    : sensor.status === "down"
      ? "down"
      : sensor.status === "warning"
        ? "warning"
        : stale
          ? "stale"
          : (sensor.status ?? "up")
  return { state, empty, fresh, stale }
}

export function isAlarmState(state: SensorVisualState): boolean {
  return state === "down" || state === "warning" || state === "stale"
}

export const stateRank: Record<SensorVisualState, number> = {
  down: 0,
  warning: 1,
  stale: 2,
  up: 3,
  unknown: 4,
}

export function stateBadgeClass(state: SensorVisualState): string {
  switch (state) {
    case "down":
      return "bg-destructive text-destructive-foreground"
    case "warning":
    case "stale":
      return "bg-warning text-warning-foreground"
    case "unknown":
      return "border border-border/50 bg-muted text-muted-foreground"
    default:
      return "bg-success text-success-foreground"
  }
}

export function stateBarClass(state: SensorVisualState): string {
  switch (state) {
    case "down":
      return "bg-destructive"
    case "warning":
    case "stale":
      return "bg-warning"
    case "unknown":
      return "bg-muted-foreground/40"
    default:
      return "bg-success"
  }
}

export function stateInsetClass(state: SensorVisualState): string {
  switch (state) {
    case "down":
      return "shadow-[inset_4px_0_0_0_var(--destructive)] bg-destructive/[0.08]"
    case "warning":
    case "stale":
      return "shadow-[inset_4px_0_0_0_var(--warning)]"
    default:
      return ""
  }
}

export function stateCardBorderClass(state: SensorVisualState): string {
  switch (state) {
    case "down":
      return "border-destructive hover:border-destructive"
    case "warning":
    case "stale":
      return "border-warning hover:border-warning"
    case "unknown":
      return "border-border/60 hover:border-border"
    default:
      return "border-border hover:border-primary"
  }
}

// Keep red strictly for alarms/errors/down; upload uses --info (sky/cyan).
export function valueToneClass(
  tone?: "download" | "upload"
): string | undefined {
  if (tone === "download") return "text-success"
  if (tone === "upload") return "text-info"
  return undefined
}

export function relativeShort(
  ts: string | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!ts) return null
  const parsed = Date.parse(ts)
  if (!Number.isFinite(parsed)) return null
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000))
  if (diffSec < 15) return "Baru saja"
  if (diffSec < 60) return `${diffSec} dtk`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} mnt`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} jam`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 7) return `${diffDay} hr`
  return formatDateTime(parsed)
}

export function absoluteTimeLabel(ts: string | null | undefined): string {
  if (!ts) return "Belum ada sampel"
  const parsed = Date.parse(ts)
  if (!Number.isFinite(parsed)) return "Belum ada sampel"
  return `${formatTime(parsed)} WIB (${formatDateTime(parsed)})`
}

// Returns a clamped 0-100 percentage only for genuine utilization metrics
// (volume/* capacity pairs and single-value "%" sensors).
export function extractUtilizationPct(sensor: Sensor): number | null {
  if (!sensor.ts) return null
  if (sensor.key.startsWith("volume|") && sensor.section) {
    const match = sensor.section.match(/(\d+(?:\.\d+)?)\s*%/)
    if (!match) return null
    const pct = Number(match[1])
    return Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : null
  }
  if (
    sensor.spark?.unit === "%" &&
    sensor.valueLines.length === 1 &&
    sensor.spark.values.length > 0
  ) {
    const latest = sensor.spark.values[sensor.spark.values.length - 1]
    if (!Number.isFinite(latest)) return null
    return Math.max(0, Math.min(100, latest))
  }
  return null
}

export function pctBarClass(
  pct: number,
  state: SensorVisualState
): string {
  if (state === "down" || pct >= 90) return "bg-destructive"
  if (state === "warning" || pct >= 75) return "bg-warning"
  return "bg-success"
}

export function deviceHost(device: Device): string {
  return String(
    device.config?.host ?? device.credential_host ?? device.config?.path ?? ""
  )
}

export function deviceKindLabel(device: Device): string {
  if (device.kind === "script") return "OLT"
  return device.kind.toUpperCase()
}

export function deviceStatusLabel(status: Device["status"]): string {
  if (status === "up") return "UP"
  if (status === "down") return "DOWN"
  return "N/A"
}
