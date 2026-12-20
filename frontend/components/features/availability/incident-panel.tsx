"use client"

import { Plus } from "lucide-react"
import Link from "next/link"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  IncidentForm,
  type PreFill,
} from "@/components/features/incidents/incident-form"
import { toLocalInput } from "@/lib/datetime"
import type { AvailabilitySegment, Incident } from "@/lib/api"

// IncidentPanel is the availability page's RFO shortcut: it pre-fills the shared
// form with an observed down span so an operator can record the cause without
// leaving the page. Full incident management lives on /incidents.
export function IncidentPanel({
  targetId,
  segments,
  editable,
}: {
  targetId: string
  segments: AvailabilitySegment[]
  editable: boolean
}) {
  const [preFill, setPreFill] = useState<PreFill | null>(null)
  const [recorded, setRecorded] = useState<Incident | null>(null)

  // The last observed down span, pre-filled in local-input form. The end is
  // clipped to "now" so an open span does not start out marked as recovered.
  const startCreate = () => {
    const down = segments.filter((segment) => segment.status === "down")
    const last = down[down.length - 1]
    if (!last) return
    const nowMs = Date.now()
    const endMs = new Date(last.end).getTime()
    setPreFill({
      startedAt: toLocalInput(last.start),
      endedAt: endMs < nowMs ? toLocalInput(last.end) : "",
    })
  }

  if (recorded) {
    return (
      <div className="mt-4 border-t-2 border-border pt-3 text-xs text-muted-foreground">
        RFO tersimpan.{" "}
        <Link
          className="text-primary underline underline-offset-2"
          href="/incidents"
        >
          Lihat insiden
        </Link>
      </div>
    )
  }

  return (
    <div className="mt-4 border-t-2 border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          Penyebab gangguan (RFO)
        </p>
        {editable && !preFill ? (
          <Button size="xs" variant="ghost" onClick={startCreate}>
            <Plus className="size-3" />
            Catat RFO
          </Button>
        ) : null}
      </div>

      {preFill ? (
        <div className="mt-3">
          <IncidentForm
            targetId={targetId}
            preFill={preFill}
            onCancel={() => setPreFill(null)}
            onSaved={(saved) => {
              setPreFill(null)
              setRecorded(saved)
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
