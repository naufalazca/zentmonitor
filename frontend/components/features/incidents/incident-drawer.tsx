"use client"

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"

import { IncidentForm } from "@/components/features/incidents/incident-form"
import { Button } from "@/components/ui/button"
import type { Device, Incident, Vendor } from "@/lib/api"

export function IncidentDrawer({
  open,
  onOpenChange,
  devices,
  vendors,
  incident,
  preFill,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  devices: Device[]
  vendors: Vendor[]
  incident: Incident | null
  preFill: { targetId: string; startedAt: string; endedAt: string } | null
  onSaved: () => void
}) {
  const targetId = incident ? incident.target_id : preFill?.targetId
  const targetDevice = devices.find((device) => device.id === targetId)
  const targetHost = String(
    targetDevice?.config?.host ??
      targetDevice?.credential_host ??
      targetDevice?.config?.path ??
      ""
  )
  const description = targetDevice
    ? targetHost
      ? `${targetDevice.name} · ${targetHost}`
      : targetDevice.name
    : "Lengkapi penyebab gangguan untuk rentang terdeteksi."

  const formKey = incident
    ? `edit-${incident.id}`
    : preFill
      ? `new-${preFill.targetId}-${preFill.startedAt}`
      : "new-empty"

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 isolate z-50 bg-black/60 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col rounded-none border-l-2 border-border bg-card text-card-foreground shadow-brutal-lg outline-none duration-200 data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-right data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-right">
          <div className="flex items-start justify-between gap-3 border-b-2 border-border bg-tone-yellow px-5 py-4 text-tone-ink">
            <div className="min-w-0">
              <DialogPrimitive.Title className="font-heading text-lg leading-tight uppercase tracking-tight">
                {incident ? "Ubah RFO" : "Catat RFO"}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 truncate font-mono text-[11px] font-medium text-tone-ink/80">
                {description}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              render={
                <Button
                  className="shrink-0 border-tone-ink bg-card text-foreground shadow-[2px_2px_0_0_var(--tone-ink)] hover:bg-muted"
                  size="icon-sm"
                  variant="outline"
                />
              }
            >
              <XIcon aria-hidden="true" />
              <span className="sr-only">Tutup</span>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {open ? (
              <IncidentForm
                devices={devices}
                framed={false}
                incident={incident ?? undefined}
                key={formKey}
                preFill={
                  incident || !preFill
                    ? undefined
                    : {
                        startedAt: preFill.startedAt,
                        endedAt: preFill.endedAt,
                      }
                }
                targetId={incident ? undefined : preFill?.targetId}
                vendors={vendors}
                onCancel={() => onOpenChange(false)}
                onSaved={onSaved}
              />
            ) : null}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
