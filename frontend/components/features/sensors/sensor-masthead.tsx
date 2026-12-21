"use client"

import { FileDown, RefreshCw } from "lucide-react"

import { type Device } from "@/lib/api"
import { Button } from "@/components/ui/button"

import { formatTime } from "./chart-utils"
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
  onToggleExport: () => void
  onRefresh: () => void
}) {
  const deviceUp = device?.status === "up"
  const deviceDown = device?.status === "down"
  const statusLabel = loading
    ? "Memuat data…"
    : deviceDown
      ? "Offline"
      : deviceUp
        ? "Online"
        : "Tidak diketahui"
  const dotClass = loading
    ? "bg-foreground/70"
    : deviceDown
      ? "bg-destructive"
      : deviceUp
        ? "bg-success"
        : "bg-muted-foreground"
  const updatedTime = lastUpdatedAt ? formatTime(Date.parse(lastUpdatedAt)) : null

  return (
    <header className="border-2 border-border bg-card shadow-brutal-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b-2 border-border bg-muted px-4 py-2 font-mono text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wide text-foreground">
            <span aria-hidden="true" className={`size-2 shrink-0 ${dotClass}`} />
            {statusLabel}
          </span>
          <span className="text-muted-foreground">
            Group: <strong className="text-foreground">{groupLabel}</strong>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
          {updatedTime ? <span>Update {updatedTime} WIB</span> : null}
          <span>Poll tiap {POLL_INTERVAL_LABEL}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4 p-4 sm:px-5">
        <div className="min-w-0">
          <h1 className="truncate font-heading text-2xl leading-tight tracking-tight uppercase sm:text-3xl">
            {device?.name ?? "Sensor"}
          </h1>
          <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
            {device
              ? `${availableGroupCount} grup · ${interfaceCount} interface · interval ${device.interval_seconds ?? 300} dtk`
              : "Pilih device untuk melihat status dan grafik sensor."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <Button
              aria-expanded={exportOpen}
              className="min-h-10"
              onClick={onToggleExport}
              variant={exportOpen ? "default" : "outline"}
            >
              <FileDown aria-hidden="true" className="size-4" />
              Export PDF
            </Button>
          )}
          <Button
            className="min-h-10"
            disabled={loading || refreshing}
            onClick={onRefresh}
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
