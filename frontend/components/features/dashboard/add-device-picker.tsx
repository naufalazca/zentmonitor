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
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid flex-1 gap-1.5">
        <span
          className="font-mono text-[10px] font-bold tracking-[0.14em] text-muted-foreground uppercase"
          id={`dashboard-graph-add-device-label-${id}`}
        >
          Tambah device ke widget ini
        </span>
        <Select
          value=""
          onValueChange={(value) => addDevice(value ?? "")}
          disabled={!addableDevices.length}
        >
          <SelectTrigger
            className="min-h-11 w-full bg-background"
            aria-labelledby={`dashboard-graph-add-device-label-${id}`}
          >
            <SelectValue>
              {addableDevices.length
                ? `Pilih device (${addableDevices.length} tersedia)`
                : "Semua device sudah dipilih"}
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
