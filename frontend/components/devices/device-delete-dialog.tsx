"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ApiError, deleteDevice, type Device } from "@/lib/api"

type Props = {
  device: Device | null
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
}

export function DeviceDeleteDialog({ device, onOpenChange, onDeleted }: Props) {
  const [error, setError] = useState("")
  const [deleting, setDeleting] = useState(false)
  const open = device !== null
  const confirm = async () => {
    if (!device) return
    setDeleting(true)
    setError("")
    try {
      await deleteDevice(device.id)
      onDeleted()
      onOpenChange(false)
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Request failed"
      if (caught instanceof ApiError && caught.status === 404) {
        onDeleted()
        onOpenChange(false)
      } else setError(message)
    } finally {
      setDeleting(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Hapus device?</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Tindakan ini akan menghapus {device?.name ?? "device ini"}. Tindakan
          tidak dapat dibatalkan.
        </p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={deleting}>
            {deleting ? "Menghapus…" : "Hapus device"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
