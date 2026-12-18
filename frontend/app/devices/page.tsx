"use client"

import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { AuthGuard } from "@/components/base/auth-guard"
import { DeviceDeleteDialog } from "@/components/devices/device-delete-dialog"
import { DeviceFormDialog } from "@/components/devices/device-form-dialog"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { LoadingState } from "@/components/ui/spinner"
import { Alert } from "@/components/ui/alert"
import { fetchDevices, fetchVendors, type Device, type Vendor } from "@/lib/api"
import { useSession } from "@/hooks/use-session"

function DevicesContent() {
  const [devices, setDevices] = useState<Device[]>([])
  const [vendors, setVendors] = useState<Vendor[]>([])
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
      const [nextDevices, nextVendors] = await Promise.all([
        fetchDevices(),
        fetchVendors(),
      ])
      setDevices(nextDevices)
      setVendors(nextVendors)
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
          <LoadingState label="Memuat device…" />
        ) : devices.length === 0 ? (
          <div className="border-2 border-dashed border-border bg-card p-12 text-center">
            <p className="font-medium">Belum ada device</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Tambahkan target untuk mulai memantau.
            </p>
            {editable ? (
              <Button className="mt-4" onClick={() => setFormOpen(true)}>
                <Plus className="size-4" />
                Tambah device
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
            <div className="flex items-center justify-between border-b-2 border-border bg-muted px-6 py-4">
              <h2 className="font-mono text-sm font-semibold">
                Daftar device
              </h2>
              <Badge variant="outline" className="font-mono">
                {devices.length} device
              </Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="border-b-2 border-border bg-muted font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Nama</th>
                    <th className="px-6 py-3.5 font-medium">Host</th>
                    <th className="px-6 py-3.5 font-medium">AS / Negara</th>
                    <th className="px-6 py-3.5 font-medium">Tipe</th>
                    <th className="px-6 py-3.5 font-medium">CID</th>
                    <th className="px-6 py-3.5 font-medium">Vendor</th>
                    <th className="px-6 py-3.5 text-right font-medium">
                      Interval
                    </th>
                    <th className="px-6 py-3.5 font-medium">Aktif</th>
                    {editable ? (
                      <th className="px-6 py-3.5 text-right font-medium">
                        Aksi
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-border/40">
                  {devices.map((device) => (
                    <tr
                      key={device.id}
                      className="transition-colors hover:bg-muted"
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <span
                            aria-hidden="true"
                            className={`size-2 shrink-0 rounded-none ${
                              device.status === "up"
                                ? "bg-success shadow-[0_0_8px_var(--success)]"
                                : device.status === "down"
                                  ? "bg-destructive shadow-[0_0_8px_var(--destructive)]"
                                  : "bg-muted-foreground/40"
                            }`}
                          />
                          <span className="font-medium">{device.name}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                        {String(
                          device.config?.host ??
                            device.credential_host ??
                            device.config?.path ??
                            ""
                        )}
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">
                        {device.ip_asn || device.as_name ? (
                          <div className="flex flex-col">
                            <span className="font-mono text-xs text-foreground">
                              {[device.ip_asn, device.country_code]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            {device.as_name ? (
                              <span
                                className="max-w-56 truncate text-xs"
                                title={device.as_name}
                              >
                                {device.as_name}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className="rounded-none border-2 border-border px-2 py-1 font-mono text-xs font-medium uppercase">
                          {device.kind}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                        {device.circuit_id || "—"}
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">
                        {vendors.find((item) => item.id === device.vendor_id)
                          ?.name ?? "—"}
                      </td>
                      <td className="px-6 py-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {device.interval_seconds}s
                      </td>
                      <td className="px-6 py-4">
                        {device.enabled ? (
                          <span className="inline-flex items-center gap-1.5 text-sm">
                            <span
                              aria-hidden="true"
                              className="size-1.5 rounded-none bg-success"
                            />
                            Ya
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                            <span
                              aria-hidden="true"
                              className="size-1.5 rounded-none bg-muted-foreground/40"
                            />
                            Tidak
                          </span>
                        )}
                      </td>
                      {editable ? (
                        <td className="px-6 py-4">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => openEdit(device)}
                              aria-label={`Ubah ${device.name}`}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            {deletable ? (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-destructive hover:text-destructive"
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
