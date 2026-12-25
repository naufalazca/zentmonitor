"use client"

import { useEffect, useState } from "react"

import { ActionList } from "@/components/features/incidents/action-list"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import {
  createIncident,
  fetchVendors,
  updateIncident,
  type Device,
  type Incident,
  type Vendor,
} from "@/lib/api"
import { nowLocalInput, toLocalInput } from "@/lib/datetime"
import { cn } from "@/lib/utils"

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

const fieldLabel =
  "block font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase"

// IncidentForm records an outage RFO. With devices it also picks the target
// (incidents page); without them the target is fixed (availability shortcut).
export function IncidentForm({
  targetId,
  devices,
  vendors: providedVendors,
  incident,
  preFill,
  framed = false,
  onSaved,
  onCancel,
}: {
  targetId?: string
  devices?: Device[]
  vendors?: Vendor[]
  incident?: Incident
  preFill?: PreFill
  framed?: boolean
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
  const [fetchedVendors, setFetchedVendors] = useState<Vendor[]>([])
  const vendors = providedVendors ?? fetchedVendors

  useEffect(() => {
    if (providedVendors) return
    let active = true
    fetchVendors()
      .then((list) => {
        if (active) setFetchedVendors(list)
      })
      .catch(() => {
        if (active) setFetchedVendors([])
      })
    return () => {
      active = false
    }
  }, [providedVendors])

  const selectedDevice = (devices ?? []).find(
    (device) => device.id === draft.targetId
  )
  const selectedDeviceHost = String(
    selectedDevice?.config?.host ??
      selectedDevice?.credential_host ??
      selectedDevice?.config?.path ??
      ""
  )

  // The target already links to its vendor; only ask the operator to pick one
  // when the device has none (or an existing incident snapshotted a different
  // vendor and is being corrected).
  const deviceVendorId = selectedDevice?.vendor_id ?? ""
  const vendorId = draft.vendorId || deviceVendorId
  const vendorLocked =
    !!deviceVendorId && (draft.id === null || vendorId === deviceVendorId)
  const lockedVendorName =
    vendors.find((item) => item.id === deviceVendorId)?.name ??
    "Vendor perangkat"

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
    <div
      className={cn(
        "space-y-4",
        framed && "border-2 border-border bg-card p-4"
      )}
    >
      {devices ? (
        draft.id !== null && selectedDevice ? (
          <div>
            <p className={fieldLabel}>Device</p>
            <div className="mt-1.5 flex h-9 items-center justify-between gap-2 border-2 border-border bg-muted px-3 text-sm">
              <span className="truncate font-semibold">
                {selectedDevice.name}
              </span>
              {selectedDeviceHost ? (
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {selectedDeviceHost}
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <label className={fieldLabel}>
            Device
            <Select
              disabled={draft.id !== null}
              items={deviceItems}
              value={draft.targetId}
              onValueChange={(value) => {
                if (value) setDraft({ ...draft, targetId: value, vendorId: "" })
              }}
            >
              <SelectTrigger className="mt-1.5 w-full font-sans normal-case">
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
        )
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={fieldLabel}>
          Mulai gangguan
          <Input
            className="mt-1.5 h-9 font-mono text-xs normal-case"
            type="datetime-local"
            value={draft.startedAt}
            onChange={(event) =>
              setDraft({ ...draft, startedAt: event.target.value })
            }
          />
        </label>
        <label className={fieldLabel}>
          Pulih (kosong = berlangsung)
          <Input
            className="mt-1.5 h-9 font-mono text-xs normal-case"
            min={draft.startedAt}
            type="datetime-local"
            value={draft.endedAt}
            onChange={(event) =>
              setDraft({ ...draft, endedAt: event.target.value })
            }
          />
        </label>
      </div>

      <div
        className={cn(
          "grid gap-3",
          draft.sof === "vendor" && "sm:grid-cols-2"
        )}
      >
        <label className={fieldLabel}>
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
            <SelectTrigger className="mt-1.5 w-full font-sans normal-case">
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
          <div>
            <p className={fieldLabel}>Vendor</p>
            <div className="mt-1.5 flex h-9 items-center border-2 border-border bg-muted px-3 text-sm font-medium text-muted-foreground">
              <span className="truncate">{lockedVendorName}</span>
            </div>
          </div>
        ) : draft.sof === "vendor" ? (
          <label className={fieldLabel}>
            Vendor
            <Select
              items={vendorItems(vendors)}
              value={vendorId || NONE}
              onValueChange={(value) => {
                if (value)
                  setDraft({ ...draft, vendorId: value === NONE ? "" : value })
              }}
            >
              <SelectTrigger className="mt-1.5 w-full font-sans normal-case">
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
      </div>

      <label className={fieldLabel}>
        RFO (Penyebab Gangguan)
        <textarea
          className="mt-1.5 min-h-24 w-full resize-y rounded-none border-2 border-border bg-card px-3 py-2 font-sans text-sm font-normal normal-case shadow-brutal-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:shadow-none focus-visible:ring-3 focus-visible:ring-ring/40"
          placeholder="Penyebab gangguan…"
          value={draft.rfo}
          onChange={(event) => setDraft({ ...draft, rfo: event.target.value })}
        />
      </label>

      {draft.id ? (
        <div className="border-t-2 border-border pt-4">
          <ActionList incidentId={draft.id} onError={setError} />
        </div>
      ) : null}

      {error ? (
        <Alert className="py-2 text-xs" variant="destructive">
          {error}
        </Alert>
      ) : null}

      <div className="flex justify-end gap-2 border-t-2 border-border pt-4">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Batal
        </Button>
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          {saving ? <Spinner className="size-3.5" /> : null}
          {saving ? "Menyimpan…" : draft.id ? "Simpan" : "Tambah RFO"}
        </Button>
      </div>
    </div>
  )
}
