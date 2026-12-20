"use client"

import { type Device } from "@/lib/api"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

interface Props {
  id: string
  devices: Device[]
  addableDevices: Device[]
  addDevice: (deviceId: string) => void
}

export function AddDevicePicker({
  id,
  devices,
  addableDevices,
  addDevice,
}: Props) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="grid flex-1 gap-2 text-sm font-medium">
        <span id={`dashboard-graph-add-device-label-${id}`}>
          Tambah device
        </span>
        <Select value="" onValueChange={(value) => addDevice(value ?? "")} disabled={!addableDevices.length}>
          <SelectTrigger className="min-h-11 w-full" aria-labelledby={`dashboard-graph-add-device-label-${id}`}>
            <SelectValue>
              {addableDevices.length ? "Pilih device" : "Semua device sudah dipilih"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {addableDevices.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!devices.length && (
        <p className="text-sm text-muted-foreground">Belum ada device.</p>
      )}
    </div>
  )
}
