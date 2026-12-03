"use client"

import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AuthGuard } from "@/components/base/auth-guard"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { CredentialFormDialog } from "@/components/credentials/credential-form-dialog"
import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useSession } from "@/hooks/use-session"
import {
  deleteCredential,
  fetchCredentials,
  type OLTCredential,
} from "@/lib/api"

function CredentialsContent() {
  const [items, setItems] = useState<OLTCredential[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<OLTCredential | null>(null)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"
  const deletable = session?.role === "superadmin"
  const fetching = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      setItems(await fetchCredentials())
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

  const remove = async (item: OLTCredential) => {
    if (!window.confirm(`Hapus kredensial ${item.name}?`)) return
    setError("")
    try {
      await deleteCredential(item.id)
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
                  Tambah kredensial
                </Button>
              ) : null}
            </>
          }
          description="Host dan login untuk kolektor skrip OLT C-DATA."
          title="Kredensial OLT"
        />
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        {loading ? (
          <div className="animate-pulse rounded-xl bg-card border border-border p-6 text-center text-sm text-muted-foreground shadow-sm">
            Memuat kredensial…
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl bg-card border border-dashed p-12 text-center shadow-sm">
            <p className="font-medium">Belum ada kredensial OLT</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Tambahkan satu, lalu pilih di device skrip.
            </p>
            {editable ? (
              <Button className="mt-4" onClick={() => setFormOpen(true)}>
                <Plus className="size-4" />
                Tambah kredensial
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl bg-card border border-border shadow-sm">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="font-mono text-sm font-semibold">
                Daftar kredensial
              </h2>
              <Badge variant="outline" className="font-mono">
                {items.length} kredensial
              </Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-border bg-muted/30 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Nama</th>
                    <th className="px-6 py-3.5 font-medium">Tipe</th>
                    <th className="px-6 py-3.5 font-medium">Host</th>
                    <th className="px-6 py-3.5 text-right font-medium">Port</th>
                    <th className="px-6 py-3.5 font-medium">Nama pengguna</th>
                    {editable ? (
                      <th className="px-6 py-3.5 text-right font-medium">
                        Aksi
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="transition-colors hover:bg-muted/30"
                    >
                      <td className="px-6 py-4 font-medium">{item.name}</td>
                      <td className="px-6 py-4">
                        <span className="rounded-md border border-border px-2 py-1 font-mono text-xs font-medium uppercase">
                          {item.kind || "cdata"}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                        {item.host}
                      </td>
                      <td className="px-6 py-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {item.port}
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                        {item.username}
                      </td>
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
      <CredentialFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        credential={editing}
        onSaved={() => void load()}
      />
    </>
  )
}

export default function CredentialsPage() {
  return (
    <AuthGuard>
      <CredentialsContent />
    </AuthGuard>
  )
}
