"use client"

import { Plus, RefreshCw, Trash2 } from "lucide-react"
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
  type Corporate,
} from "@/lib/api"

function CorporatesContent() {
  const [corporates, setCorporates] = useState<Corporate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [saving, setSaving] = useState(false)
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
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            ) : null}

            <div className="rounded-lg border bg-background p-4">
              <div className="flex flex-wrap gap-2">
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
                  variant="outline"
                  onClick={() => void add()}
                  disabled={saving || !name.trim()}
                >
                  <Plus className="size-4" />
                  Add
                </Button>
              </div>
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
                        <td className="px-4 py-3 font-medium">{corp.name}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {new Date(corp.created_at).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-3">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${corp.name}`}
                            onClick={() => void remove(corp)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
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
