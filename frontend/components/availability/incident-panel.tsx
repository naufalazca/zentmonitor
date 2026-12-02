"use client"

import { Download, Pencil, Plus } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  createIncident,
  downloadIncidentPdf,
  updateIncident,
  type Incident,
} from "@/lib/api"

// toLocalInput converts a UTC ISO timestamp to a datetime-local value in the
// browser's zone, so an operator can edit the outage in local wall-clock time.
function toLocalInput(value: string): string {
  const d = new Date(value)
  const offset = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - offset).toISOString().slice(0, 16)
}

function nowLocalInput(): string {
  return toLocalInput(new Date().toISOString())
}

// fromLocalInput turns a datetime-local value (local wall clock) into a UTC ISO
// timestamp the API stores, matching the availability range convention.
function fromLocalInput(value: string): string {
  return new Date(value).toISOString()
}

function formatWindow(value: string): string {
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

type Draft = {
  // Existing incident id, or null when creating a new one.
  id: string | null
  startedAt: string
  endedAt: string
  rfo: string
}

function emptyDraft(): Draft {
  return { id: null, startedAt: nowLocalInput(), endedAt: "", rfo: "" }
}

function draftFromIncident(incident: Incident): Draft {
  return {
    id: incident.id,
    startedAt: toLocalInput(incident.started_at),
    endedAt: incident.ended_at ? toLocalInput(incident.ended_at) : "",
    rfo: incident.rfo,
  }
}

// IncidentPanel lists an operator's RFO notes for one device and, when the
// caller may write, lets them add a note or close/edit an ongoing outage.
export function IncidentPanel({
  targetId,
  incidents,
  editable,
  onChanged,
}: {
  targetId: string
  incidents: Incident[]
  editable: boolean
  onChanged: (saved: Incident) => void
}) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const startCreate = () => {
    setError("")
    setDraft(emptyDraft())
  }

  const startEdit = (incident: Incident) => {
    setError("")
    setDraft(draftFromIncident(incident))
  }

  const cancel = () => {
    setDraft(null)
    setError("")
  }

  const save = async () => {
    if (!draft) return
    if (!draft.startedAt) {
      setError("Waktu mulai wajib diisi.")
      return
    }
    if (!draft.rfo.trim()) {
      setError("RFO wajib diisi.")
      return
    }
    setSaving(true)
    setError("")
    try {
      const input = {
        target_id: targetId,
        started_at: fromLocalInput(draft.startedAt),
        ended_at: draft.endedAt ? fromLocalInput(draft.endedAt) : null,
        rfo: draft.rfo.trim(),
      }
      const saved = draft.id
        ? await updateIncident(draft.id, input)
        : await createIncident(input)
      setDraft(null)
      onChanged(saved)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  const closeNow = async (incident: Incident) => {
    setSaving(true)
    setError("")
    try {
      const saved = await updateIncident(incident.id, {
        target_id: incident.target_id,
        started_at: incident.started_at,
        ended_at: new Date().toISOString(),
        rfo: incident.rfo,
      })
      onChanged(saved)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  const download = async (incident: Incident) => {
    setDownloadingId(incident.id)
    setError("")
    try {
      await downloadIncidentPdf(incident.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unduh gagal")
    } finally {
      setDownloadingId(null)
    }
  }

  // Nothing to show a read-only viewer: no recorded RFO. Writers still get the
  // "Catat RFO" affordance.
  if (incidents.length === 0 && !editable && !draft) {
    return null
  }

  return (
    <div className="mt-4 border-t border-border/60 pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          Penyebab gangguan (RFO)
        </p>
        {editable && !draft ? (
          <Button size="xs" variant="ghost" onClick={startCreate}>
            <Plus className="size-3" />
            Catat RFO
          </Button>
        ) : null}
      </div>

      {incidents.length === 0 && !draft ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Belum ada RFO untuk rentang ini.
        </p>
      ) : null}

      {incidents.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {incidents.map((incident) => (
            <li
              className="rounded-lg border border-border/60 bg-muted/20 p-2.5 text-xs"
              key={incident.id}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words">{incident.rfo}</p>
                  <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                    {formatWindow(incident.started_at)} –{" "}
                    {incident.ended_at
                      ? formatWindow(incident.ended_at)
                      : "berlangsung"}
                  </p>
                </div>
                {editable ? (
                  <div className="flex shrink-0 gap-1">
                    <Button
                      aria-label="Ubah RFO"
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => startEdit(incident)}
                    >
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      aria-label="Unduh laporan PDF"
                      disabled={downloadingId === incident.id}
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => void download(incident)}
                    >
                      <Download className="size-3" />
                    </Button>
                  </div>
                ) : (
                  <Button
                    aria-label="Unduh laporan PDF"
                    className="shrink-0"
                    disabled={downloadingId === incident.id}
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => void download(incident)}
                  >
                    <Download className="size-3" />
                  </Button>
                )}
              </div>
              {editable && !incident.ended_at ? (
                <Button
                  className="mt-2 h-7"
                  disabled={saving}
                  size="xs"
                  variant="outline"
                  onClick={() => void closeNow(incident)}
                >
                  Tandai pulih sekarang
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {draft ? (
        <div className="mt-3 space-y-2 rounded-lg border border-border/60 p-2.5">
          <label className="block text-[11px] text-muted-foreground">
            Mulai gangguan
            <Input
              className="mt-1 h-8"
              type="datetime-local"
              value={draft.startedAt}
              onChange={(event) =>
                setDraft({ ...draft, startedAt: event.target.value })
              }
            />
          </label>
          <label className="block text-[11px] text-muted-foreground">
            Pulih (kosongkan bila masih berlangsung)
            <Input
              className="mt-1 h-8"
              min={draft.startedAt}
              type="datetime-local"
              value={draft.endedAt}
              onChange={(event) =>
                setDraft({ ...draft, endedAt: event.target.value })
              }
            />
          </label>
          <label className="block text-[11px] text-muted-foreground">
            RFO
            <textarea
              className="mt-1 min-h-16 w-full resize-y rounded-lg border border-border bg-input px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
              placeholder="Penyebab gangguan…"
              value={draft.rfo}
              onChange={(event) =>
                setDraft({ ...draft, rfo: event.target.value })
              }
            />
          </label>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={cancel}>
              Batal
            </Button>
            <Button size="sm" disabled={saving} onClick={() => void save()}>
              {saving ? "Menyimpan…" : draft.id ? "Simpan" : "Tambah RFO"}
            </Button>
          </div>
        </div>
      ) : error ? (
        <p className="mt-2 text-xs text-destructive">{error}</p>
      ) : null}
    </div>
  )
}
