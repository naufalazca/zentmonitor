"use client"

import { ChevronRight } from "lucide-react"
import { Fragment } from "react"

import { Badge } from "@/components/ui/badge"
import type { Incident, SLAStatus, SLADevice } from "@/lib/api"
import { cn } from "@/lib/utils"

import {
  SOF_ORDER,
  dayBand,
  dayTitle,
  formatDuration,
  formatDurationShort,
  formatPct,
  sofColor,
  sofIncluded,
  sofLabel,
  statusLabel,
  type SoFKey,
} from "./sla-format"

export type SLAIncidentSpan = {
  key: string
  targetId: string
  rfo: string
  sof: string
  startedAt: string
  endedAt: string | null
  ongoing: boolean
  durationSeconds: number
}

export type IncidentSpanMap = Map<string, SLAIncidentSpan[]>

// buildIncidentSpans clips each operator incident to the report window and
// indexes it per target, so the detail row can list the incidents behind the
// count without re-fetching anything.
export function buildIncidentSpans(
  incidents: Incident[],
  fromMs: number,
  toMs: number
): IncidentSpanMap {
  const map: IncidentSpanMap = new Map()
  for (const inc of incidents) {
    const start = Math.max(new Date(inc.started_at).getTime(), fromMs)
    const endRaw = inc.ended_at ? new Date(inc.ended_at).getTime() : toMs
    const end = Math.min(endRaw, toMs)
    const durationSeconds = Math.max(0, Math.round((end - start) / 1000))
    const span: SLAIncidentSpan = {
      key: inc.id,
      targetId: inc.target_id,
      rfo: inc.rfo?.trim() || "(tanpa RFO)",
      sof: inc.sof ?? "",
      startedAt: inc.started_at,
      endedAt: inc.ended_at,
      ongoing: inc.ended_at === null,
      durationSeconds,
    }
    const list = map.get(inc.target_id)
    if (list) list.push(span)
    else map.set(inc.target_id, [span])
  }
  for (const list of map.values()) {
    list.sort((a, b) => b.durationSeconds - a.durationSeconds)
  }
  return map
}

function formatWhen(iso: string): string {
  return `${new Date(iso).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })} WIB`
}

function StatusBadge({ status }: { status: SLAStatus }) {
  if (status === "ok") {
    return (
      <Badge className="border-border bg-tone-lime text-tone-ink">
        {statusLabel(status)}
      </Badge>
    )
  }
  if (status === "breach") {
    return (
      <Badge className="border-border bg-tone-coral text-tone-ink">
        {statusLabel(status)}
      </Badge>
    )
  }
  return <Badge variant="muted">{statusLabel(status)}</Badge>
}

function SoFBreakdownBlock({ device }: { device: SLADevice }) {
  const total = SOF_ORDER.reduce(
    (sum, key) => sum + (device.sof_breakdown[key] ?? 0),
    0
  )
  const present = SOF_ORDER.filter(
    (key) => (device.sof_breakdown[key] ?? 0) > 0
  )
  return (
    <div>
      <h4 className="mb-3 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
        Komposisi downtime · periode
      </h4>
      {total === 0 ? (
        <p className="font-mono text-[11px] text-muted-foreground">
          Tidak ada downtime pada periode ini.
        </p>
      ) : (
        <>
          <div className="flex h-[22px] overflow-hidden border-2 border-border bg-muted">
            {present.map((key) => {
              const value = device.sof_breakdown[key] ?? 0
              return (
                <span
                  className="block h-full"
                  key={key}
                  style={{
                    width: `${((value / total) * 100).toFixed(2)}%`,
                    background: sofColor(key),
                    opacity: sofIncluded(key) ? 1 : 0.55,
                  }}
                  title={`${sofLabel(key)}: ${formatDuration(value)}`}
                />
              )
            })}
          </div>
          <div className="mt-3 flex flex-col gap-1.5">
            {present.map((key) => {
              const value = device.sof_breakdown[key] ?? 0
              const included = sofIncluded(key)
              return (
                <div
                  className="flex items-center gap-2 font-mono text-[11px]"
                  key={key}
                >
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 border border-border"
                    style={{
                      background: sofColor(key),
                      opacity: included ? 1 : 0.55,
                    }}
                  />
                  <span className="flex-1">{sofLabel(key)}</span>
                  <span className="font-bold tabular-nums">
                    {formatDurationShort(value)}
                  </span>
                  <Badge
                    className="px-1.5 text-[9px]"
                    variant={included ? "outline" : "muted"}
                  >
                    {included ? "Dihitung" : "Dikecualikan"}
                  </Badge>
                </div>
              )
            })}
          </div>
          <p className="mt-3 border-2 border-dashed border-border/50 bg-background px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
            Downtime <span className="font-bold text-foreground">tanpa kategori</span>{" "}
            tetap dihitung ke SLA selama kebijakan “Tanpa kategori” aktif.
          </p>
        </>
      )}
    </div>
  )
}

function DeviceDetail({
  device,
  spans,
}: {
  device: SLADevice
  spans: SLAIncidentSpan[]
}) {
  const top = spans.slice(0, 5)
  const more = spans.length - top.length
  return (
    <tr className="border-t-2 border-border bg-background/60">
      <td colSpan={9} className="p-0">
        <div className="grid border-t-2 border-border lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)]">
          <div className="min-w-0 p-4 sm:p-5">
            <SoFBreakdownBlock device={device} />
          </div>
          <div className="min-w-0 border-t-2 border-border p-4 sm:p-5 lg:border-t-0 lg:border-l-2">
            <h4 className="mb-3 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
              Insiden berdampak ({device.incident_count})
            </h4>
            {top.length === 0 ? (
              <p className="font-mono text-[11px] text-muted-foreground">
                Belum ada insiden (RFO) tercatat untuk perangkat ini.
              </p>
            ) : (
              <div>
                {top.map((span) => (
                  <div
                    className="flex items-baseline gap-3 border-b border-dashed border-border/40 py-2 text-xs last:border-b-0"
                    key={span.key}
                  >
                    <span className="min-w-24 font-mono text-xs font-bold tabular-nums">
                      {formatDurationShort(span.durationSeconds)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold break-words">{span.rfo}</div>
                      <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                        {formatWhen(span.startedAt)}
                        {span.endedAt
                          ? ` → ${formatWhen(span.endedAt)}`
                          : " → berlangsung"}
                      </div>
                    </div>
                    <Badge
                      className="shrink-0 px-1.5 text-[9px]"
                      variant={span.sof ? "info" : "muted"}
                    >
                      {span.sof === "kita"
                        ? "Kita"
                        : span.sof === "vendor"
                          ? "Vendor"
                          : span.sof === "pelanggan"
                            ? "Pelanggan"
                            : "Tanpa SoF"}
                    </Badge>
                  </div>
                ))}
                {more > 0 ? (
                  <p className="mt-2 font-mono text-[10px] text-muted-foreground">
                    + {more} insiden lain di halaman Insiden
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </td>
    </tr>
  )
}

export function SLADeviceTable({
  devices,
  spansByTarget,
  openId,
  onToggle,
}: {
  devices: SLADevice[]
  spansByTarget: IncidentSpanMap
  openId: string | null
  onToggle: (targetId: string) => void
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[940px] border-collapse">
        <thead>
          <tr>
            {[
              "Perangkat",
              "SLA",
              "Selisih",
              "Downtime dihitung",
              "Dikecualikan",
              "Insiden",
              "Harian",
              "Status",
              "",
            ].map((label) => (
              <th
                className="border-b-2 border-border px-2.5 py-2.5 text-left font-mono text-[10px] font-bold tracking-[0.1em] whitespace-nowrap text-muted-foreground uppercase"
                key={label}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => {
            const open = openId === device.target_id
            const delta =
              device.uptime_pct === null
                ? null
                : device.uptime_pct - device.target_pct
            const spans = spansByTarget.get(device.target_id) ?? []
            return (
              <Fragment key={device.target_id}>
                <tr
                  aria-expanded={open}
                  className={cn(
                    "cursor-pointer border-b border-border/40 hover:bg-muted",
                    open && "bg-muted"
                  )}
                  tabIndex={0}
                  onClick={() => onToggle(device.target_id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      onToggle(device.target_id)
                    }
                  }}
                >
                  <td className="max-w-64 px-2.5 py-2.5 align-middle">
                    <div className="text-[13px] leading-tight font-bold tracking-tight break-words uppercase">
                      {device.name}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {device.host || "—"}
                    </div>
                  </td>
                  <td className="px-2.5 py-2.5 align-middle">
                    <div
                      className={cn(
                        "font-mono text-xl leading-none font-bold tabular-nums",
                        device.status === "breach" && "text-destructive"
                      )}
                    >
                      {formatPct(device.uptime_pct)}
                      {device.uptime_pct !== null ? (
                        <span className="text-[11px]">%</span>
                      ) : null}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                      target {formatPct(device.target_pct)}%
                      {device.target_override ? " · override" : ""}
                    </div>
                  </td>
                  <td
                    className={cn(
                      "px-2.5 py-2.5 font-mono text-[11px] tabular-nums align-middle",
                      delta === null
                        ? "text-muted-foreground"
                        : delta < 0
                          ? "text-destructive"
                          : "text-success"
                    )}
                  >
                    {delta === null
                      ? "—"
                      : `${delta > 0 ? "+" : ""}${formatPct(delta)}`}
                  </td>
                  <td className="px-2.5 py-2.5 font-mono text-xs tabular-nums align-middle whitespace-nowrap">
                    {device.down_seconds > 0 ? (
                      <>
                        {formatDurationShort(device.down_seconds)}
                        <span className="block text-[10px] text-muted-foreground">
                          {formatDuration(device.down_seconds)}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 font-mono text-xs tabular-nums align-middle whitespace-nowrap">
                    {device.excluded_down_seconds > 0 ? (
                      <>
                        {formatDurationShort(device.excluded_down_seconds)}
                        <span className="block text-[10px] text-muted-foreground">
                          {formatDuration(device.excluded_down_seconds)}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td
                    className={cn(
                      "px-2.5 py-2.5 font-mono text-xs tabular-nums align-middle",
                      device.incident_count === 0 && "text-muted-foreground"
                    )}
                  >
                    {device.incident_count || "—"}
                  </td>
                  <td className="px-2.5 py-2.5 align-middle">
                    <div className="flex gap-0.5">
                      {device.days.map((day) => (
                        <span
                          className={cn("block h-[18px] w-[5px]", dayBand(day))}
                          key={day.date}
                          title={dayTitle(day)}
                        />
                      ))}
                    </div>
                  </td>
                  <td className="px-2.5 py-2.5 align-middle">
                    <StatusBadge status={device.status} />
                  </td>
                  <td className="px-2.5 py-2.5 align-middle">
                    <ChevronRight
                      aria-hidden="true"
                      className={cn(
                        "size-4 text-muted-foreground transition-transform",
                        open && "rotate-90"
                      )}
                    />
                  </td>
                </tr>
                {open ? <DeviceDetail device={device} spans={spans} /> : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// Re-export for callers that only need the SoF key type.
export type { SoFKey }
