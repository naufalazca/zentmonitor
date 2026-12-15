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
import { createVendor, updateVendor, type Vendor } from "@/lib/api"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  vendor: Vendor | null
  onSaved: () => void
}

// VendorFormDialog creates or renames a vendor. One field — keep it that way
// until contacts/contracts actually need storing.
export function VendorFormDialog({ open, onOpenChange, vendor, onSaved }: Props) {
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      setName(vendor?.name ?? "")
      setError("")
    }, 0)
    return () => window.clearTimeout(timer)
  }, [vendor, open])

  const submit = async () => {
    if (!name.trim()) return setError("Nama wajib diisi")
    setSaving(true)
    setError("")
    try {
      if (vendor) await updateVendor(vendor.id, { name: name.trim() })
      else await createVendor({ name: name.trim() })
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
          <DialogTitle>{vendor ? "Ubah vendor" : "Tambah vendor"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="vendor-name">Nama vendor</Label>
            <Input
              id="vendor-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Menyimpan…" : "Simpan vendor"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
