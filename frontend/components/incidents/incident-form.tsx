"use client"

import { useEffect, useState } from "react"

import { ActionList } from "@/components/incidents/action-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  createIncident,
  fetchVendors,
  updateIncident,
  type Device,
  type Incident,
  type Vendor,
} from "@/lib/api"

// toLocalInput converts a UTC ISO timestamp to a datetime-local value in the
// browser's zone, so an operator can edit the outage in local wall-clock time.
export function toLocalInput(value: string): string {
  const d = new Date(value)
  const offset = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - offset).toISOString().slice(0, 16)
}

export function nowLocalInput(): string {
  return toLocalInput(new Date().toISOString())
}

// fromLocalInput turns a datetime-local value (local wall clock) into a UTC ISO
// timestamp the API stores, matching the availability range convention.
function fromLocalInput(value: string): string {
  return new Date(value).toISOString()
}

export type PreFill = { startedAt: string; endedAt: string }

const NONE = "__none__"

const sofItems = {
  [NONE]: "Belum diketahui",
  kita: "Kita",
  vendor: "Vendor",
  pelanggan: "Pelanggan",
}

const vendorItems = (vendors: Vendor[]) => ({
  [NONE]: "Pilih vendor…",
  ...Object.fromEntries(vendors.map((item) => [item.id, item.name])),
})

type Draft = {
  // Existing incident id, or null when creating a new one.
  id: string | null
  targetId: string
  startedAt: string
  endedAt: string
  rfo: string
  // Segment of Fault: "" (belum diketahui), "kita", "vendor", "pelanggan".
  sof: string
  vendorId: string
}

function emptyDraft(targetId: string, preFill?: PreFill): Draft {
  return {
    id: null,
    targetId,
    startedAt: preFill?.startedAt ?? nowLocalInput(),
    endedAt: preFill?.endedAt ?? "",
    rfo: "",
    sof: "",
    vendorId: "",
  }
}

function draftFromIncident(incident: Incident): Draft {
  return {
    id: incident.id,
    targetId: incident.target_id,
    startedAt: toLocalInput(incident.started_at),
    endedAt: incident.ended_at ? toLocalInput(incident.ended_at) : "",
    rfo: incident.rfo,
    sof: incident.sof ?? "",
    vendorId: incident.vendor_id ?? "",
  }
}

// IncidentForm records an outage RFO. With devices it also picks the target
// (incidents page); without them the target is fixed (availability shortcut).
export function IncidentForm({
  targetId,
  devices,
  incident,
  preFill,
  onSaved,
  onCancel,
}: {
  targetId?: string
  devices?: Device[]
  incident?: Incident
  preFill?: PreFill
  onSaved: (saved: Incident) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<Draft>(() =>
    incident
      ? draftFromIncident(incident)
      : emptyDraft(targetId ?? "", preFill)
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [vendors, setVendors] = useState<Vendor[]>([])

  useEffect(() => {
    let active = true
    fetchVendors()
      .then((list) => {
        if (active) setVendors(list)
      })
      .catch(() => {
        if (active) setVendors([])
      })
    return () => {
      active = false
    }
  }, [])

  // The target already links to its vendor; only ask the operator to pick one
  // when the device has none (or an existing incident snapshotted a different
  // vendor and is being corrected).
  const deviceVendorId =
    (devices ?? []).find((device) => device.id === draft.targetId)?.vendor_id ??
    ""
  const vendorId = draft.vendorId || deviceVendorId
  const vendorLocked =
    !!deviceVendorId && (draft.id === null || vendorId === deviceVendorId)
  const lockedVendorName =
    vendors.find((item) => item.id === deviceVendorId)?.name ?? "Vendor perangkat"

  const save = async () => {
    if (!draft.targetId) {
      setError("Device wajib dipilih.")
      return
    }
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
        target_id: draft.targetId,
        started_at: fromLocalInput(draft.startedAt),
        ended_at: draft.endedAt ? fromLocalInput(draft.endedAt) : null,
        rfo: draft.rfo.trim(),
        sof: draft.sof || null,
        vendor_id: draft.sof === "vendor" && vendorId ? vendorId : null,
      }
      const saved = draft.id
        ? await updateIncident(draft.id, input)
        : await createIncident(input)
      onSaved(saved)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  const deviceItems = Object.fromEntries(
    (devices ?? []).map((device) => [device.id, device.name])
  )

  return (
    <div className="space-y-3 rounded-none border-2 border-border p-3">
      {devices ? (
        <label className="block text-[11px] text-muted-foreground">
          Device
          <Select
            disabled={draft.id !== null}
            items={deviceItems}
            value={draft.targetId}
            onValueChange={(value) => {
              if (value) setDraft({ ...draft, targetId: value, vendorId: "" })
            }}
          >
            <SelectTrigger className="mt-1 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {devices.map((device) => (
                <SelectItem key={device.id} value={device.id}>
                  {device.name}
                  <span className="text-muted-foreground">
                    {device.status}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      ) : null}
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
        Segment of Fault
        <Select
          items={sofItems}
          value={draft.sof || NONE}
          onValueChange={(value) => {
            const sof = value && value !== NONE ? value : ""
            setDraft({
              ...draft,
              sof,
              // Drop the vendor when the fault is not on a vendor segment.
              vendorId: sof === "vendor" ? draft.vendorId : "",
            })
          }}
        >
          <SelectTrigger className="mt-1 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Belum diketahui</SelectItem>
            <SelectItem value="kita">Kita</SelectItem>
            <SelectItem value="vendor">Vendor</SelectItem>
            <SelectItem value="pelanggan">Pelanggan</SelectItem>
          </SelectContent>
        </Select>
      </label>
      {draft.sof === "vendor" && vendorLocked ? (
        <div className="text-[11px] text-muted-foreground">
          Vendor
          <div className="mt-1 h-8 border-2 border-border bg-muted px-3 text-sm leading-7">
            {lockedVendorName}
          </div>
        </div>
      ) : draft.sof === "vendor" ? (
        <label className="block text-[11px] text-muted-foreground">
          Vendor
          <Select
            items={vendorItems(vendors)}
            value={vendorId || NONE}
            onValueChange={(value) => {
              if (value) setDraft({ ...draft, vendorId: value === NONE ? "" : value })
            }}
          >
            <SelectTrigger className="mt-1 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Pilih vendor…</SelectItem>
              {vendors.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      ) : null}
      <label className="block text-[11px] text-muted-foreground">
        RFO
        <textarea
          className="mt-1 min-h-16 w-full resize-y rounded-none border-2 border-border bg-card px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          placeholder="Penyebab gangguan…"
          value={draft.rfo}
          onChange={(event) => setDraft({ ...draft, rfo: event.target.value })}
        />
      </label>
      {draft.id ? (
        <ActionList
          incidentId={draft.id}
          onError={setError}
        />
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Batal
        </Button>
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          {saving ? "Menyimpan…" : draft.id ? "Simpan" : "Tambah RFO"}
        </Button>
      </div>
    </div>
  )
}
