"use client"

import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AuthGuard } from "@/components/base/auth-guard"
import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { CredentialFormDialog } from "@/components/credentials/credential-form-dialog"
import { Alert } from "@/components/ui/alert"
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
    <div className="min-h-svh bg-muted/30">
      <Header />
      <div className="flex">
        <Sidebar />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">
          <div className="mx-auto w-full max-w-[1600px] space-y-7">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  Kredensial OLT
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  Host dan login untuk kolektor skrip OLT C-DATA.
                </p>
              </div>
              <div className="flex gap-2">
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
              </div>
            </div>
            {error ? (
              <Alert variant="destructive" className="mb-4">
                {error}
              </Alert>
            ) : null}
            {loading ? (
              <div className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
                Memuat kredensial…
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-lg border bg-card p-10 text-center">
                <p className="font-medium">Belum ada kredensial OLT</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Tambahkan satu, lalu pilih di device skrip.
                </p>
                {editable ? (
                  <Button className="mt-4" onClick={() => setFormOpen(true)}>
                    Tambah kredensial
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">Nama</th>
                      <th className="px-4 py-3 font-medium">Tipe</th>
                      <th className="px-4 py-3 font-medium">Host</th>
                      <th className="px-4 py-3 font-medium">Port</th>
                      <th className="px-4 py-3 font-medium">Nama pengguna</th>
                      {editable ? (
                        <th className="px-4 py-3 font-medium">Aksi</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-3 font-medium">{item.name}</td>
                        <td className="px-4 py-3 uppercase">
                          {item.kind || "cdata"}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {item.host}
                        </td>
                        <td className="px-4 py-3">{item.port}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {item.username}
                        </td>
                        <td className="px-4 py-3">
                          {editable ? (
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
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
                                  size="sm"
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
            )}
          </div>
        </main>
      </div>
      <CredentialFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        credential={editing}
        onSaved={() => void load()}
      />
    </div>
  )
}

export default function CredentialsPage() {
  return (
    <AuthGuard>
      <CredentialsContent />
    </AuthGuard>
  )
}
