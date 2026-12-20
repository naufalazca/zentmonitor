"use client"

import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AuthGuard } from "@/components/layout/auth-guard"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import { VendorFormDialog } from "@/components/features/vendors/vendor-form-dialog"
import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { useSession } from "@/hooks/use-session"
import {
  deleteVendor,
  fetchVendors,
  type Vendor,
} from "@/lib/api"

function VendorsContent() {
  const [items, setItems] = useState<Vendor[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Vendor | null>(null)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"
  const deletable = session?.role === "superadmin"
  const fetching = useRef(false)
  const pending = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) {
      pending.current = true
      return
    }
    fetching.current = true
    setError("")
    try {
      setItems(await fetchVendors())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
      if (pending.current) {
        pending.current = false
        void load()
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const remove = async (item: Vendor) => {
    if (!window.confirm(`Hapus vendor ${item.name}?`)) return
    setError("")
    try {
      await deleteVendor(item.id)
      void load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    }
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
                  Tambah vendor
                </Button>
              ) : null}
            </>
          }
          description="Pihak ketiga yang link-nya membawa device terpantau."
          title="Vendor"
        />
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        {loading ? (
          <LoadingState label="Memuat vendor…" />
        ) : items.length === 0 ? (
          <div className="border-2 border-dashed border-border bg-card p-12 text-center">
            <p className="font-medium">Belum ada vendor</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Tambahkan vendor untuk menandai device yang melewati link vendor.
            </p>
            {editable ? (
              <Button className="mt-4" onClick={() => setFormOpen(true)}>
                <Plus className="size-4" />
                Tambah vendor
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
            <div className="flex items-center justify-between border-b-2 border-border bg-muted px-6 py-4">
              <h2 className="font-mono text-sm font-semibold">Daftar vendor</h2>
              <Badge variant="outline" className="font-mono">
                {items.length} vendor
              </Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="border-b-2 border-border bg-muted font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Nama</th>
                    {editable ? (
                      <th className="px-6 py-3.5 text-right font-medium">
                        Aksi
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-border/40">
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="transition-colors hover:bg-muted"
                    >
                      <td className="px-6 py-4 font-medium">{item.name}</td>
                      <td className="px-6 py-4">
                        {editable ? (
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Ubah ${item.name}`}
                              onClick={() => {
                                setEditing(item)
                                setFormOpen(true)
                              }}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            {deletable ? (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-destructive hover:text-destructive"
                                aria-label={`Hapus ${item.name}`}
                                onClick={() => void remove(item)}
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </PageLayout>
      <VendorFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        vendor={editing}
        onSaved={() => void load()}
      />
    </>
  )
}

export default function VendorsPage() {
  return (
    <AuthGuard>
      <VendorsContent />
    </AuthGuard>
  )
}
