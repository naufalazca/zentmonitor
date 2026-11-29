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
          <DialogTitle>Delete device?</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          This will remove {device?.name ?? "this device"}.
        </p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={deleting}>
            {deleting ? "Deleting…" : "Delete device"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
