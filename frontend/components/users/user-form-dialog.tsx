"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  createUser,
  fetchCorporates,
  ROLE_LABELS,
  type Corporate,
  type Role,
} from "@/lib/api"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

const NONE = "__none__"
const roles: Role[] = ["superadmin", "manager", "client"]

export function UserFormDialog({ open, onOpenChange, onSaved }: Props) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [role, setRole] = useState<Role>("client")
  const [corporateId, setCorporateId] = useState<string>(NONE)
  const [corporates, setCorporates] = useState<Corporate[]>([])
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      setUsername("")
      setPassword("")
      setRole("client")
      setCorporateId(NONE)
      setError("")
    }, 0)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    let active = true
    fetchCorporates()
      .then((list) => {
        if (active) setCorporates(list)
      })
      .catch(() => {
        if (active) setCorporates([])
      })
    return () => {
      active = false
    }
  }, [open])

  const needsCorp = role === "client"

  const submit = async () => {
    if (!username.trim()) return setError("username wajib diisi")
    if (password.length < 8) return setError("password minimal 8 karakter")
    if (needsCorp && corporateId === NONE)
      return setError("user client wajib punya corporate")
    setSaving(true)
    setError("")
    try {
      await createUser({
        username: username.trim(),
        password,
        role,
        corporate_id: needsCorp ? corporateId : null,
      })
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add user</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="user-username">Username</Label>
            <Input
              id="user-username"
              autoComplete="off"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="user-password">Password</Label>
            <Input
              id="user-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label>Role</Label>
            <Select
              value={role}
              onValueChange={(value) => {
                if (value) setRole(value as Role)
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((option) => (
                  <SelectItem key={option} value={option}>
                    {ROLE_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {needsCorp ? (
            <div className="grid gap-2">
              <Label>Corporate</Label>
              <Select
                value={corporateId}
                onValueChange={(value) => {
                  if (value) setCorporateId(value)
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Pilih corporate…</SelectItem>
                  {corporates.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Client hanya melihat perangkat corporate ini.
              </p>
            </div>
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Saving…" : "Save user"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
