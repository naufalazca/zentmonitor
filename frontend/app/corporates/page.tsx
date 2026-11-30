"use client"

import { Check, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AuthGuard } from "@/components/base/auth-guard"
import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSession } from "@/hooks/use-session"
import {
  createCorporate,
  deleteCorporate,
  fetchCorporates,
  updateCorporate,
  type Corporate,
} from "@/lib/api"

function CorporatesContent() {
  const [corporates, setCorporates] = useState<Corporate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState("")
  const session = useSession()
  const isSuperadmin = session?.role === "superadmin"
  const fetching = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      setCorporates(await fetchCorporates())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [])

  useEffect(() => {
    if (!isSuperadmin) return
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [isSuperadmin, load])

  const add = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    setError("")
    try {
      await createCorporate(trimmed)
      setName("")
      void load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  const remove = async (corp: Corporate) => {
    if (!window.confirm(`Delete corporate ${corp.name}?`)) return
    setError("")
    try {
      await deleteCorporate(corp.id)
      void load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    }
  }

  const startEdit = (corp: Corporate) => {
    setEditingId(corp.id)
    setEditingName(corp.name)
    setError("")
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditingName("")
  }

  const saveEdit = async (corp: Corporate) => {
    const trimmed = editingName.trim()
    if (!trimmed) return
    if (trimmed === corp.name) return cancelEdit()
    setSaving(true)
    setError("")
    try {
      await updateCorporate(corp.id, trimmed)
      cancelEdit()
      void load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  if (session && !isSuperadmin) {
    return (
      <div className="min-h-svh bg-muted/30">
        <Header />
        <div className="flex">
          <Sidebar />
          <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">
            <div className="rounded-lg border bg-background p-10 text-center text-sm text-muted-foreground">
              Hanya superadmin yang dapat mengelola corporate.
            </div>
          </main>
        </div>
      </div>
    )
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
                  Corporates
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  Setiap user client harus terikat ke salah satu corporate.
                </p>
              </div>
              <Button
                variant="outline"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw className="size-4" />
                Refresh
              </Button>
            </div>

            {error ? (
              <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-4">
              <Input
                className="max-w-xs"
                placeholder="Nama corporate baru"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void add()
                }}
              />
              <Button
                onClick={() => void add()}
                disabled={saving || !name.trim()}
              >
                <Plus className="size-4" />
                Add
              </Button>
            </div>

            {loading ? (
              <div className="rounded-lg border bg-background p-8 text-center text-sm text-muted-foreground">
                Loading corporates…
              </div>
            ) : corporates.length === 0 ? (
              <div className="rounded-lg border bg-background p-10 text-center">
                <p className="font-medium">Belum ada corporate</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Tambahkan corporate sebelum membuat user client.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border bg-background">
                <table className="w-full min-w-[480px] text-left text-sm">
                  <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Created</th>
                      <th className="px-4 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {corporates.map((corp) => (
                      <tr key={corp.id}>
                        <td className="px-4 py-3 font-medium">
                          {editingId === corp.id ? (
                            <Input
                              autoFocus
                              className="h-8 max-w-xs"
                              value={editingName}
                              onChange={(event) =>
                                setEditingName(event.target.value)
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Enter" && !saving)
                                  void saveEdit(corp)
                                if (event.key === "Escape") cancelEdit()
                              }}
                            />
                          ) : (
                            corp.name
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {new Date(corp.created_at).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-3">
                          {editingId === corp.id ? (
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label="Save"
                                disabled={saving || !editingName.trim()}
                                onClick={() => void saveEdit(corp)}
                              >
                                <Check className="size-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label="Cancel"
                                onClick={cancelEdit}
                              >
                                <X className="size-4" />
                              </Button>
                            </div>
                          ) : (
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Edit ${corp.name}`}
                                onClick={() => startEdit(corp)}
                              >
                                <Pencil className="size-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Delete ${corp.name}`}
                                onClick={() => void remove(corp)}
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            </div>
                          )}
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
    </div>
  )
}

export default function CorporatesPage() {
  return (
    <AuthGuard>
      <CorporatesContent />
    </AuthGuard>
  )
}
