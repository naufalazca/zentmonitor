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
  createCredential,
  type OLTCredential,
  type OLTCredentialInput,
  updateCredential,
} from "@/lib/api"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  credential: OLTCredential | null
  onSaved: () => void
}

type FormState = OLTCredentialInput

const emptyForm: FormState = {
  name: "",
  kind: "cdata",
  host: "",
  port: 1005,
  username: "",
  password: "",
}

// Add an entry here when a new OLT script/family is supported.
const credentialKinds = [{ value: "cdata", label: "C-DATA (FD1602S)" }]

export function CredentialFormDialog({
  open,
  onOpenChange,
  credential,
  onSaved,
}: Props) {
  const [form, setForm] = useState<FormState>(emptyForm)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      setForm(
        credential
          ? {
              name: credential.name,
              kind: credential.kind ?? "cdata",
              host: credential.host,
              port: credential.port,
              username: credential.username,
              password: "",
            }
          : emptyForm
      )
      setError("")
    }, 0)
    return () => window.clearTimeout(timer)
  }, [credential, open])

  const submit = async () => {
    if (!form.name.trim()) return setError("name required")
    if (!form.host.trim()) return setError("host required")
    if (!form.username.trim()) return setError("username required")
    if (!credential && !form.password?.trim())
      return setError("password required")
    setSaving(true)
    setError("")
    try {
      const payload = {
        ...form,
        password: form.password?.trim() ? form.password : undefined,
      }
      if (credential) await updateCredential(credential.id, payload)
      else await createCredential(payload)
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
          <DialogTitle>
            {credential ? "Edit OLT credential" : "Add OLT credential"}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="credential-name">Name</Label>
            <Input
              id="credential-name"
              value={form.name}
              onChange={(event) =>
                setForm({ ...form, name: event.target.value })
              }
            />
          </div>
          <div className="grid gap-2">
            <Label>OLT type</Label>
            <Select
              value={form.kind}
              onValueChange={(value) => {
                if (value) setForm({ ...form, kind: value })
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {credentialKinds.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div className="grid gap-2">
              <Label htmlFor="credential-host">Host</Label>
              <Input
                id="credential-host"
                value={form.host}
                onChange={(event) =>
                  setForm({ ...form, host: event.target.value })
                }
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="credential-port">Port</Label>
              <Input
                id="credential-port"
                type="number"
                min="1"
                max="65535"
                value={form.port}
                onChange={(event) =>
                  setForm({ ...form, port: Number(event.target.value) })
                }
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="credential-username">Username</Label>
            <Input
              id="credential-username"
              autoComplete="off"
              value={form.username}
              onChange={(event) =>
                setForm({ ...form, username: event.target.value })
              }
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="credential-password">Password</Label>
            <Input
              id="credential-password"
              type="password"
              autoComplete="new-password"
              placeholder={credential ? "unchanged" : ""}
              value={form.password ?? ""}
              onChange={(event) =>
                setForm({ ...form, password: event.target.value })
              }
            />
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Saving…" : "Save credential"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
