"use client"

import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { AuthGuard } from "@/components/base/auth-guard"
import { DeviceDeleteDialog } from "@/components/devices/device-delete-dialog"
import { DeviceFormDialog } from "@/components/devices/device-form-dialog"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { StatusBadge } from "@/components/status-badge"
import { Alert } from "@/components/ui/alert"
import { fetchDevices, type Device } from "@/lib/api"
import { useSession } from "@/hooks/use-session"

const statusVariants = {
  up: "success",
  down: "destructive",
  unknown: "muted",
} as const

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
    <>
      <PageLayout>
        <PageHeader
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw className="size-4" />
                Muat ulang
              </Button>
              {editable ? (
                <Button
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  <Plus className="size-4" />
                  Tambah device
                </Button>
              ) : null}
            </>
          }
          description="Target yang dipantau Zentmonitor."
          title="Device"
        />
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        {loading ? (
          <div className="rounded-xl bg-card border border-border p-6 text-center text-sm text-muted-foreground">
            Memuat device…
          </div>
        ) : devices.length === 0 ? (
          <div className="rounded-xl bg-card border border-border p-8 text-center">
            <p className="font-medium">Belum ada device</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Tambahkan target untuk mulai memantau.
            </p>
            {editable ? (
              <Button className="mt-4" onClick={() => setFormOpen(true)}>
                Tambah device
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl bg-card border border-border">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-border bg-muted/20 font-mono text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-4 font-medium">Nama</th>
                  <th className="px-5 py-4 font-medium">Host</th>
                  <th className="px-5 py-4 font-medium">AS / Negara</th>
                  <th className="px-5 py-4 font-medium">Tipe</th>
                  <th className="px-5 py-4 font-medium">Status</th>
                  <th className="px-5 py-4 font-medium">Interval</th>
                  <th className="px-5 py-4 font-medium">Aktif</th>
                  {editable ? (
                    <th className="px-5 py-4 font-medium">Aksi</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {devices.map((device) => (
                  <tr key={device.id}>
                    <td className="px-5 py-4 font-medium">{device.name}</td>
                    <td className="px-5 py-4 text-muted-foreground">
                      {String(device.config?.host ?? device.config?.path ?? "")}
                    </td>
                    <td className="px-5 py-4 text-muted-foreground">
                      {device.ip_asn || device.as_name ? (
                        <div className="flex flex-col">
                          <span className="text-foreground">
                            {[device.ip_asn, device.country_code]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          {device.as_name ? (
                            <span className="text-xs" title={device.as_name}>
                              {device.as_name}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-5 py-4 uppercase">{device.kind}</td>
                    <td className="px-5 py-4">
                      <StatusBadge
                        className="capitalize"
                        variant={statusVariants[device.status]}
                      >
                        {device.status}
                      </StatusBadge>
                    </td>
                    <td className="px-5 py-4">{device.interval_seconds}s</td>
                    <td className="px-5 py-4">
                      {device.enabled ? "Ya" : "Tidak"}
                    </td>
                    {editable ? (
                      <td className="px-5 py-4">
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEdit(device)}
                            aria-label={`Ubah ${device.name}`}
                          >
                            <Pencil className="size-4" />
                          </Button>
                          {deletable ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleting(device)}
                              aria-label={`Hapus ${device.name}`}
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
        <p className="text-right text-xs text-muted-foreground">
          IP data{" "}
          <a
            className="underline underline-offset-2 hover:text-foreground"
            href="https://ipinfo.io"
            rel="noreferrer"
            target="_blank"
          >
            powered by IPinfo
          </a>
        </p>
      </PageLayout>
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
    </>
  )
}

export default function DevicesPage() {
  return (
    <AuthGuard>
      <DevicesContent />
    </AuthGuard>
  )
}
