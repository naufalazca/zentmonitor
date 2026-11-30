"use client"

import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { AuthGuard } from "@/components/base/auth-guard"
import { DeviceDeleteDialog } from "@/components/devices/device-delete-dialog"
import { DeviceFormDialog } from "@/components/devices/device-form-dialog"
import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { fetchDevices, type Device } from "@/lib/api"
import { useSession } from "@/hooks/use-session"

const statusStyles = {
  up: "bg-emerald-500/10 text-emerald-700",
  down: "bg-red-500/10 text-red-700",
  unknown: "bg-muted text-muted-foreground",
}

function DevicesContent() {
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Device | null>(null)
  const [deleting, setDeleting] = useState<Device | null>(null)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"
  const deletable = session?.role === "superadmin"
  const fetching = useRef(false)
  const modalOpen = formOpen || deleting !== null
  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      setDevices(await fetchDevices())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!modalOpen) void load()
    }, 10000)
    return () => window.clearInterval(timer)
  }, [load, modalOpen])
  const openEdit = (device: Device) => {
    setEditing(device)
    setFormOpen(true)
  }
  const closeForm = (open: boolean) => {
    setFormOpen(open)
    if (!open) setEditing(null)
  }
  return (
    <div className="min-h-svh bg-muted/30">
      <Header />
      <div className="flex">
        <Sidebar />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">
          <div className="mx-auto w-full max-w-[1600px] space-y-7">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  Devices
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  Targets monitored by Zentmonitor.
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => void load()}
                  disabled={loading}
                >
                  <RefreshCw className="size-4" />
                  Refresh
                </Button>
                {editable ? (
                  <Button
                    onClick={() => {
                      setEditing(null)
                      setFormOpen(true)
                    }}
                  >
                    <Plus className="size-4" />
                    Add device
                  </Button>
                ) : null}
              </div>
            </div>
            {error ? (
              <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            ) : null}
            {loading ? (
              <div className="rounded-lg border bg-background p-8 text-center text-sm text-muted-foreground">
                Loading devices…
              </div>
              ) : devices.length === 0 ? (
                <div className="rounded-lg border bg-background p-10 text-center">
                  <p className="font-medium">Belum ada device</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Add a target to start monitoring.
                  </p>
                  {editable ? (
                    <Button className="mt-4" onClick={() => setFormOpen(true)}>
                      Add device
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border bg-background">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">Name</th>
                        <th className="px-4 py-3 font-medium">Host</th>
                        <th className="px-4 py-3 font-medium">Kind</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium">Interval</th>
                        <th className="px-4 py-3 font-medium">Enabled</th>
                        {editable ? (
                          <th className="px-4 py-3 font-medium">Actions</th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {devices.map((device) => (
                        <tr key={device.id}>
                          <td className="px-4 py-3 font-medium">
                            {device.name}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {String(
                              device.config?.host ?? device.config?.path ?? ""
                            )}
                          </td>
                          <td className="px-4 py-3 uppercase">{device.kind}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`rounded px-2 py-1 text-xs font-medium ${statusStyles[device.status]}`}
                            >
                              {device.status}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {device.interval_seconds}s
                          </td>
                          <td className="px-4 py-3">
                            {device.enabled ? "Yes" : "No"}
                          </td>
                          {editable ? (
                            <td className="px-4 py-3">
                              <div className="flex gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => openEdit(device)}
                                  aria-label={`Edit ${device.name}`}
                                >
                                  <Pencil className="size-4" />
                                </Button>
                                {deletable ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setDeleting(device)}
                                    aria-label={`Delete ${device.name}`}
                                  >
                                    <Trash2 className="size-4" />
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </main>
      </div>
      <DeviceFormDialog
        open={formOpen}
        onOpenChange={closeForm}
        device={editing}
        onSaved={() => void load()}
      />
      <DeviceDeleteDialog
        device={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        onDeleted={() => void load()}
      />
    </div>
  )
}

export default function DevicesPage() {
  return (
    <AuthGuard>
      <DevicesContent />
    </AuthGuard>
  )
}
