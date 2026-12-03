"use client"

import { Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AuthGuard } from "@/components/base/auth-guard"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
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
      <PageLayout>
        <div className="rounded-xl bg-card border border-border p-8 text-center text-sm text-muted-foreground">
          Hanya superadmin yang dapat mengelola pengguna.
        </div>
      </PageLayout>
    )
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
              <Button onClick={() => setFormOpen(true)}>
                <Plus className="size-4" />
                Tambah pengguna
              </Button>
            </>
          }
          description="Akun login dan perannya."
          title="Pengguna"
        />

        {error ? <Alert variant="destructive">{error}</Alert> : null}

        {loading ? (
          <div className="animate-pulse rounded-xl bg-card border border-border p-6 text-center text-sm text-muted-foreground shadow-sm">
            Memuat pengguna…
          </div>
        ) : users.length === 0 ? (
          <div className="rounded-xl bg-card border border-dashed p-12 text-center shadow-sm">
            <p className="font-medium">Belum ada pengguna</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Tambahkan pengguna untuk mulai mengelola akses.
            </p>
            <Button className="mt-4" onClick={() => setFormOpen(true)}>
              <Plus className="size-4" />
              Tambah pengguna
            </Button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl bg-card border border-border shadow-sm">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="font-mono text-sm font-semibold">
                Daftar pengguna
              </h2>
              <Badge variant="outline" className="font-mono">
                {users.length} pengguna
              </Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-border bg-muted/30 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Nama pengguna</th>
                    <th className="px-6 py-3.5 font-medium">Peran</th>
                    <th className="px-6 py-3.5 font-medium">Korporat</th>
                    <th className="px-6 py-3.5 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {users.map((user) => (
                    <tr
                      key={user.id}
                      className="transition-colors hover:bg-muted/30"
                    >
                      <td className="px-6 py-4 font-medium">{user.username}</td>
                      <td className="px-6 py-4">
                        <Badge
                          variant={user.role === "superadmin" ? "default" : "outline"}
                          className="capitalize"
                        >
                          {ROLE_LABELS[user.role]}
                        </Badge>
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">
                        {user.corporate_id
                          ? (corpNames.get(user.corporate_id) ??
                            user.corporate_id)
                          : "—"}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex justify-end">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:text-destructive"
                            aria-label={`Hapus ${user.username}`}
                            onClick={() => void removeUser(user)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </PageLayout>
      <UserFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={() => void load()}
      />
    </>
  )
}

export default function UsersPage() {
  return (
    <AuthGuard>
      <UsersContent />
    </AuthGuard>
  )
}
