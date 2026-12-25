"use client"

import { ChevronRight, Download, Pencil, Plus } from "lucide-react"
import { useState } from "react"

import { BarStamp } from "@/components/layout/panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  formatDuration,
  formatWindow,
  sofLabel,
  spanDurationSeconds,
} from "@/components/features/incidents/incident-utils"
import type { Incident } from "@/lib/api"
import type { IncidentGroup } from "@/lib/incidents"
import { cn } from "@/lib/utils"

export function IncidentLedgerRow({
  group,
  stored,
  vendorName,
  incidentById,
  editable,
  closingId,
  downloadingId,
  onRecord,
  onEdit,
  onCloseNow,
  onDownload,
}: {
  group: IncidentGroup
  stored?: Incident
  vendorName?: string
  incidentById: Map<string, Incident>
  editable: boolean
  closingId: string | null
  downloadingId: string | null
  onRecord: (span: {
    targetId: string
    startedAt: string
    endedAt: string | null
  }) => void
  onEdit: (incident: Incident) => void
  onCloseNow: (incident: Incident) => void
  onDownload: (incidentId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const sof = sofLabel(stored?.sof, vendorName)

  return (
    <li>
      <div className="grid grid-cols-1 gap-3 px-4 py-4 transition-colors hover:bg-muted/60 sm:px-5 lg:grid-cols-[minmax(170px,1.05fr)_minmax(200px,1.05fr)_minmax(220px,1.55fr)_auto] lg:items-center lg:gap-4">
        {/* Column 1: Device & Host */}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "size-2.5 shrink-0 rounded-none",
                group.ongoing ? "bg-destructive" : "bg-success"
              )}
            />
            <p className="truncate font-semibold">{group.name}</p>
          </div>
          <p className="mt-0.5 truncate pl-[18px] font-mono text-xs text-muted-foreground tabular-nums">
            {group.host || "—"}
          </p>
        </div>

        {/* Column 2: Status, Duration, Flapping, Window */}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={group.ongoing ? "destructive" : "success"}>
              {group.ongoing ? "Berlangsung" : "Pulih"}
            </Badge>
            <span className="font-mono text-xs font-bold tabular-nums">
              {formatDuration(group.downSeconds)}
            </span>
            {group.count > 1 ? (
              <button
                aria-expanded={expanded}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-none border-2 border-border px-2 py-0.5 font-mono text-[10px] font-bold uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  expanded
                    ? "bg-foreground text-background shadow-none"
                    : "bg-card text-foreground shadow-brutal-sm hover:bg-primary hover:text-primary-foreground"
                )}
                onClick={() => setExpanded((value) => !value)}
                type="button"
              >
                {group.count}× flapping
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    "size-3 transition-transform duration-150",
                    expanded && "rotate-90"
                  )}
                />
              </button>
            ) : null}
          </div>
          <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {formatWindow(group.startedAt)} –{" "}
            {group.endedAt ? formatWindow(group.endedAt) : "berlangsung"}
          </p>
        </div>

        {/* Column 3: RFO & SoF/Vendor Stamp */}
        <div className="min-w-0">
          <p
            className={cn(
              "text-sm break-words",
              group.rfo ? "text-foreground" : "italic text-muted-foreground"
            )}
          >
            {group.rfo || "Belum ada RFO."}
          </p>
          {sof || group.incidentId == null ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {sof ? <BarStamp>{sof}</BarStamp> : null}
              {group.incidentId == null ? (
                <Badge variant="warning">Perlu RFO</Badge>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Column 4: Quick Actions */}
        <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
          {group.incidentId == null ? (
            editable ? (
              <Button
                size="sm"
                variant={group.ongoing ? "default" : "outline"}
                onClick={() => onRecord(group)}
              >
                <Plus aria-hidden="true" className="size-3.5" />
                Catat RFO
              </Button>
            ) : null
          ) : (
            <>
              {editable && stored && !stored.ended_at ? (
                <Button
                  disabled={closingId === stored.id}
                  size="sm"
                  variant="outline"
                  onClick={() => onCloseNow(stored)}
                >
                  {closingId === stored.id ? (
                    <Spinner className="size-3.5" />
                  ) : null}
                  Tandai pulih
                </Button>
              ) : null}
              {editable && stored ? (
                <Button
                  aria-label={`Ubah RFO ${group.name}`}
                  size="sm"
                  variant="ghost"
                  onClick={() => onEdit(stored)}
                >
                  <Pencil aria-hidden="true" className="size-3.5" />
                  Ubah
                </Button>
              ) : null}
              <Button
                aria-label={`Unduh laporan PDF ${group.name}`}
                disabled={downloadingId === group.incidentId}
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (group.incidentId) onDownload(group.incidentId)
                }}
              >
                {downloadingId === group.incidentId ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Download aria-hidden="true" className="size-3.5" />
                )}
                PDF
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Expanded Flapping Spans Sub-panel */}
      {group.count > 1 && expanded ? (
        <div className="border-t-2 border-border bg-muted px-4 py-3.5 sm:pr-5 sm:pl-11">
          <p className="mb-2.5 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
            Rincian {group.count} gangguan pada {group.name}
          </p>
          <ol className="space-y-2.5">
            {group.spans.map((span, index) => {
              const spanStored = span.incidentId
                ? incidentById.get(span.incidentId)
                : undefined
              return (
                <li
                  className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:items-center"
                  key={span.key}
                >
                  <span
                    aria-hidden="true"
                    className="flex size-8 items-center justify-center border-2 border-border bg-tone-coral font-mono text-[11px] font-bold text-tone-ink shadow-brutal-sm tabular-nums"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="min-w-0 border-l-2 border-destructive pl-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                      <span className="font-bold text-foreground">
                        {formatWindow(span.startedAt)} –{" "}
                        {span.endedAt
                          ? formatWindow(span.endedAt)
                          : "berlangsung"}
                      </span>
                      <span className="text-muted-foreground">
                        ·{" "}
                        {formatDuration(
                          spanDurationSeconds(span.startedAt, span.endedAt)
                        )}
                      </span>
                    </div>
                    <p
                      className={cn(
                        "mt-0.5 text-xs break-words",
                        span.rfo
                          ? "text-muted-foreground"
                          : "italic text-muted-foreground"
                      )}
                    >
                      {span.rfo || "Belum ada RFO."}
                    </p>
                  </div>
                  <div className="col-start-2 flex flex-wrap items-center gap-2 sm:col-start-auto sm:justify-end">
                    <Badge variant={span.incidentId ? "success" : "warning"}>
                      {span.incidentId ? "Tercatat" : "Perlu RFO"}
                    </Badge>
                    {editable ? (
                      spanStored ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => onEdit(spanStored)}
                        >
                          <Pencil aria-hidden="true" className="size-3" />
                          Ubah
                        </Button>
                      ) : span.incidentId == null ? (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => onRecord(span)}
                        >
                          <Plus aria-hidden="true" className="size-3" />
                          Catat RFO
                        </Button>
                      ) : null
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      ) : null}
    </li>
  )
}
