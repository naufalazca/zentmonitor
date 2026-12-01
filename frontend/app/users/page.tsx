"use client"

import { Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AuthGuard } from "@/components/base/auth-guard"
import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { UserFormDialog } from "@/components/users/user-form-dialog"
import { useSession } from "@/hooks/use-session"
import {
  deleteUser,
  fetchCorporates,
  fetchUsers,
  ROLE_LABELS,
  type Corporate,
  type User,
} from "@/lib/api"

function UsersContent() {
  const [users, setUsers] = useState<User[]>([])
  const [corporates, setCorporates] = useState<Corporate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const session = useSession()
  const isSuperadmin = session?.role === "superadmin"
  const fetching = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      const [userList, corpList] = await Promise.all([
        fetchUsers(),
        fetchCorporates(),
      ])
      setUsers(userList)
      setCorporates(corpList)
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

  const corpNames = new Map(corporates.map((c) => [c.id, c.name]))

  const removeUser = async (user: User) => {
    if (!window.confirm(`Hapus pengguna ${user.username}?`)) return
    setError("")
    try {
      await deleteUser(user.id)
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
              Hanya superadmin yang dapat mengelola pengguna.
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
                  Pengguna
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  Akun login dan perannya.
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
                <Button onClick={() => setFormOpen(true)}>
                  <Plus className="size-4" />
                  Tambah pengguna
                </Button>
              </div>
            </div>

            {error ? (
              <Alert variant="destructive" className="mb-4">
                {error}
              </Alert>
            ) : null}

            {loading ? (
              <div className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
                Memuat pengguna…
              </div>
            ) : users.length === 0 ? (
              <div className="rounded-lg border bg-card p-10 text-center">
                <p className="font-medium">Belum ada pengguna</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Tambahkan pengguna untuk mulai mengelola akses.
                </p>
                <Button className="mt-4" onClick={() => setFormOpen(true)}>
                  Tambah pengguna
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">Nama pengguna</th>
                      <th className="px-4 py-3 font-medium">Peran</th>
                      <th className="px-4 py-3 font-medium">Korporat</th>
                      <th className="px-4 py-3 font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td className="px-4 py-3 font-medium">
                          {user.username}
                        </td>
                        <td className="px-4 py-3">{ROLE_LABELS[user.role]}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {user.corporate_id
                            ? (corpNames.get(user.corporate_id) ??
                              user.corporate_id)
                            : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Hapus ${user.username}`}
                            onClick={() => void removeUser(user)}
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
      <UserFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={() => void load()}
      />
    </div>
  )
}

export default function UsersPage() {
  return (
    <AuthGuard>
      <UsersContent />
    </AuthGuard>
  )
}
