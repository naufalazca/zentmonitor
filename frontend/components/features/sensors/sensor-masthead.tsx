"use client"

import { FileDown, PanelLeftOpen, RefreshCw } from "lucide-react"

import { type Device } from "@/lib/api"
import { Button } from "@/components/ui/button"

import { formatTime } from "./chart-utils"
import {
  deviceHost,
  deviceKindLabel,
  stateBadgeClass,
} from "./sensor-ui"
import { POLL_INTERVAL_LABEL } from "./use-sensor-board"

export function SensorMasthead({
  device,
  groupLabel,
  availableGroupCount,
  interfaceCount,
  loading,
  refreshing,
  lastUpdatedAt,
  canExport,
  exportOpen,
  railCollapsed,
  onExpandRail,
  onToggleExport,
  onRefresh,
}: {
  device?: Device
  groupLabel: string
  availableGroupCount: number
  interfaceCount: number
  loading: boolean
  refreshing: boolean
  lastUpdatedAt: string | null
  canExport: boolean
  exportOpen: boolean
  railCollapsed: boolean
  onExpandRail: () => void
  onToggleExport: () => void
  onRefresh: () => void
}) {
  const deviceUp = device?.status === "up"
  const deviceDown = device?.status === "down"
  const statusLabel = loading
    ? "Memuat"
    : deviceDown
      ? "Offline"
      : deviceUp
        ? "Online"
        : "N/A"
  const badgeTone = loading
    ? "border border-border bg-muted text-foreground"
    : deviceDown
      ? stateBadgeClass("down")
      : deviceUp
        ? stateBadgeClass("up")
        : stateBadgeClass("unknown")
  const updatedTime = lastUpdatedAt ? formatTime(Date.parse(lastUpdatedAt)) : null
  const host = device ? deviceHost(device) : ""

  return (
    <header className="border-2 border-border bg-card px-4 py-3 shadow-brutal-sm sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {railCollapsed && (
            <Button
              aria-label="Tampilkan panel device"
              className="mt-0.5 hidden h-9 shrink-0 lg:inline-flex"
              onClick={onExpandRail}
              size="sm"
              variant="outline"
            >
              <PanelLeftOpen aria-hidden="true" className="size-4" />
              Devices
            </Button>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate font-heading text-xl leading-tight tracking-tight uppercase sm:text-2xl">
                {device?.name ?? "Sensor"}
              </h1>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${badgeTone}`}
              >
                <span aria-hidden="true" className="size-1.5 bg-current" />
                {statusLabel}
              </span>
              {device && (
                <span className="border border-border/60 bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground uppercase">
                  {deviceKindLabel(device)}
                </span>
              )}
              {groupLabel && groupLabel !== "Semua group" && (
                <span className="border border-border/60 bg-background px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                  {groupLabel}
                </span>
              )}
            </div>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
              {device
                ? [
                    host || null,
                    `${availableGroupCount} grup`,
                    `${interfaceCount} interface`,
                    `Poll ${POLL_INTERVAL_LABEL}`,
                    updatedTime ? `Update ${updatedTime} WIB` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "Pilih device dari panel kiri untuk melihat status dan grafik sensor."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <Button
              aria-expanded={exportOpen}
              className="min-h-9"
              onClick={onToggleExport}
              size="sm"
              variant={exportOpen ? "default" : "outline"}
            >
              <FileDown aria-hidden="true" className="size-4" />
              Export PDF
            </Button>
          )}
          <Button
            className="min-h-9"
            disabled={loading || refreshing}
            onClick={onRefresh}
            size="sm"
            variant="outline"
          >
            <RefreshCw
              aria-hidden="true"
              className={refreshing ? "size-4 animate-spin" : "size-4"}
            />
            {refreshing ? "Memperbarui…" : "Muat ulang"}
          </Button>
        </div>
      </div>
    </header>
  )
}
