"use client"

import { cn } from "@/lib/utils"
import {
  formatDuration,
  type IncidentStatusFilter,
} from "@/components/features/incidents/incident-utils"

export function IncidentKpiStrip({
  ongoingCount,
  pendingRfoCount,
  deviceCount,
  totalEvents,
  totalDownSeconds,
  activeFilter,
  onSelectFilter,
}: {
  ongoingCount: number
  pendingRfoCount: number
  deviceCount: number
  totalEvents: number
  totalDownSeconds: number
  activeFilter: IncidentStatusFilter
  onSelectFilter: (filter: IncidentStatusFilter) => void
}) {
  const toggleFilter = (target: IncidentStatusFilter) => {
    onSelectFilter(activeFilter === target ? "all" : target)
  }

  return (
    <div
      aria-label="Ringkasan insiden"
      className="grid grid-cols-2 border-2 border-border bg-card shadow-brutal lg:grid-cols-4"
    >
      <button
        aria-pressed={activeFilter === "ongoing"}
        className={cn(
          "flex cursor-pointer flex-col gap-1 p-4 text-left transition-colors focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
          ongoingCount > 0
            ? "bg-tone-coral text-tone-ink hover:bg-[color-mix(in_oklch,var(--tone-coral),white_8%)]"
            : "bg-card text-foreground hover:bg-muted",
          activeFilter === "ongoing" && "ring-2 ring-foreground ring-inset"
        )}
        onClick={() => toggleFilter("ongoing")}
        type="button"
      >
        <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.12em] uppercase opacity-85">
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-none",
              ongoingCount > 0 ? "bg-tone-ink" : "bg-success"
            )}
          />
          Berlangsung
        </span>
        <span className="font-mono text-2xl leading-none font-bold tabular-nums">
          {ongoingCount}
        </span>
        <span className="font-mono text-[10px] opacity-75">
          {ongoingCount > 0 ? "Klik untuk filter" : "Semua terkendali"}
        </span>
      </button>

      <button
        aria-pressed={activeFilter === "no-rfo"}
        className={cn(
          "flex cursor-pointer flex-col gap-1 border-l-2 border-border bg-card p-4 text-left text-foreground transition-colors hover:bg-muted focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
          activeFilter === "no-rfo" && "ring-2 ring-foreground ring-inset"
        )}
        onClick={() => toggleFilter("no-rfo")}
        type="button"
      >
        <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-none",
              pendingRfoCount > 0 ? "bg-warning" : "bg-muted-foreground/50"
            )}
          />
          Belum ada RFO
        </span>
        <span
          className={cn(
            "font-mono text-2xl leading-none font-bold tabular-nums",
            pendingRfoCount > 0 && "text-warning"
          )}
        >
          {pendingRfoCount}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {pendingRfoCount > 0 ? "Menunggu catatan" : "Semua tercatat"}
        </span>
      </button>

      <button
        aria-pressed={activeFilter === "all"}
        className={cn(
          "flex cursor-pointer flex-col gap-1 border-t-2 border-border bg-card p-4 text-left text-foreground transition-colors hover:bg-muted focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset lg:border-t-0 lg:border-l-2",
          activeFilter === "all" && "ring-2 ring-foreground ring-inset"
        )}
        onClick={() => onSelectFilter("all")}
        type="button"
      >
        <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
          Perangkat
        </span>
        <span className="font-mono text-2xl leading-none font-bold tabular-nums">
          {deviceCount}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
          {totalEvents} kejadian total
        </span>
      </button>

      <div className="flex flex-col gap-1 border-t-2 border-l-2 border-border bg-card p-4 lg:border-t-0">
        <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
          Total Downtime
        </span>
        <span className="font-mono text-2xl leading-none font-bold tabular-nums">
          {formatDuration(totalDownSeconds)}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          Rentang terpilih
        </span>
      </div>
    </div>
  )
}
