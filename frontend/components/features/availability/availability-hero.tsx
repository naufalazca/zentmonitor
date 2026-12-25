"use client"

import { Activity, CircleAlert, Clock3, TrendingDown } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { formatDuration } from "./availability-utils"
import { statusLabel } from "./availability-format"
import type { TargetAvailability } from "@/lib/api"

export function Hero({ row }: { row: TargetAvailability }) {
  const noData = row.observed_seconds === 0 || row.uptime_pct === null
  const metrics = [
    {
      label: "Durasi down",
      value: formatDuration(row.down_seconds),
      hint:
        row.excluded_down_seconds > 0
          ? `${formatDuration(row.excluded_down_seconds)} dikecualikan dari SLA`
          : "Total dalam periode laporan",
      icon: TrendingDown,
      tone: "bg-tone-coral text-tone-ink",
    },
    {
      label: "Durasi up",
      value: formatDuration(row.up_seconds),
      hint: `${formatDuration(row.observed_seconds)} observasi`,
      icon: Clock3,
      tone: "bg-card text-foreground",
    },
    {
      label: "Kejadian down",
      value: String(row.segments.length),
      hint: "Rentang down terdeteksi otomatis",
      icon: CircleAlert,
      tone: "bg-muted text-foreground",
    },
  ]

  return (
    <section
      aria-labelledby="device-summary-title"
      className="grid overflow-hidden border-2 border-border bg-card shadow-brutal-lg lg:grid-cols-[minmax(0,7fr)_minmax(280px,5fr)]"
    >
      <div className="min-w-0 p-5 sm:p-7 lg:p-8">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 border-2 border-border bg-tone-yellow px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-tone-ink uppercase shadow-brutal-sm">
            <Activity aria-hidden="true" className="size-3.5" />
            Ringkasan device
          </span>
          <Badge
            className={
              row.current_status === "up"
                ? "border-success text-foreground"
                : row.current_status === "down"
                  ? "border-destructive text-foreground"
                  : ""
            }
            variant={row.current_status === "unknown" ? "muted" : "outline"}
          >
            {statusLabel(row.current_status)}
          </Badge>
        </div>
        <h2
          className="mt-6 font-heading text-2xl tracking-tight break-words uppercase sm:text-3xl"
          id="device-summary-title"
        >
          {row.name}
        </h2>
        <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
          {row.host || "Host belum diatur"} · {row.kind}
        </p>

        <div className="mt-8 flex min-h-24 items-end gap-3 sm:min-h-32">
          {noData ? (
            <div>
              <p className="font-sans text-7xl leading-none font-semibold tracking-tighter sm:text-8xl">
                —
              </p>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">
                Belum ada sampel polling yang cukup untuk menghitung uptime.
              </p>
            </div>
          ) : (
            <p className="font-sans text-[clamp(4.5rem,10vw,8rem)] leading-[0.8] font-semibold tracking-[-0.065em]">
              {row.uptime_pct?.toFixed(2)}
              <span className="ml-1 text-[0.35em] tracking-normal">%</span>
            </p>
          )}
        </div>
        <p className="mt-5 font-mono text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
          Uptime periode ini
        </p>

        <div className="mt-7 max-w-xl">
          <div className="flex items-baseline justify-between gap-3 font-mono text-xs">
            <span className="text-muted-foreground">Cakupan sampel</span>
            <span className="font-bold tabular-nums">
              {row.coverage_pct.toFixed(1)}%
            </span>
          </div>
          <div
            aria-label="Cakupan sampel"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={row.coverage_pct}
            className="mt-2 h-2.5 overflow-hidden border border-border bg-muted"
            role="meter"
          >
            <div
              className="h-full bg-primary"
              style={{
                width: `${Math.max(0, Math.min(100, row.coverage_pct))}%`,
              }}
            />
          </div>
        </div>
      </div>

      <dl className="grid border-t-2 border-border sm:grid-cols-3 lg:grid-cols-1 lg:border-t-0 lg:border-l-2">
        {metrics.map(({ label, value, hint, icon: Icon, tone }, index) => (
          <div
            className={`flex min-w-0 flex-col justify-center p-5 sm:p-6 ${index > 0 ? "border-t-2 border-border sm:border-t-0 sm:border-l-2 lg:border-t-2 lg:border-l-0" : ""} ${tone}`}
            key={label}
          >
            <dt className="flex items-center justify-between gap-3 font-mono text-[11px] font-bold tracking-wider uppercase">
              {label}
              <Icon aria-hidden="true" className="size-4 shrink-0" />
            </dt>
            <dd className="mt-3 font-sans text-2xl leading-tight font-semibold break-words sm:text-3xl">
              {value}
            </dd>
            <dd className="mt-1.5 font-mono text-[11px] opacity-80">{hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
