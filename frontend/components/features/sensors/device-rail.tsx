"use client"

import { useState } from "react"
import {
  ChevronRight,
  PanelLeftClose,
  Search,
  Server,
  X,
} from "lucide-react"

import { type Device } from "@/lib/api"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import {
  deviceHost,
  deviceKindLabel,
  deviceStatusLabel,
  relativeShort,
  stateBadgeClass,
} from "./sensor-ui"

type DeviceStatusFilter = "all" | "down" | "up" | "unknown"

function statusRank(status: Device["status"]): number {
  if (status === "down") return 0
  if (status === "up") return 1
  return 2
}

function DevicePanel({
  devices,
  visibleDevices,
  targetId,
  group,
  groupOptions,
  corporateNames,
  alarmCount,
  onGroupChange,
  onSelectDevice,
  onCollapse,
  inDialog = false,
}: {
  devices: Device[]
  visibleDevices: Device[]
  targetId: string
  group: string
  groupOptions: { id: string; name: string }[]
  corporateNames: Record<string, string>
  alarmCount: number
  onGroupChange: (next: string) => void
  onSelectDevice: (id: string) => void
  onCollapse?: () => void
  inDialog?: boolean
}) {
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<DeviceStatusFilter>("all")

  const downCount = visibleDevices.filter((d) => d.status === "down").length
  const upCount = visibleDevices.filter((d) => d.status === "up").length
  const unknownCount = visibleDevices.length - downCount - upCount

  const q = search.trim().toLowerCase()
  const filtered = visibleDevices
    .filter((device) => {
      if (statusFilter !== "all" && device.status !== statusFilter) return false
      if (!q) return true
      const corp = device.corporate_id
        ? (corporateNames[device.corporate_id] ?? "")
        : ""
      return `${device.name} ${deviceHost(device)} ${device.circuit_id ?? ""} ${corp} ${deviceKindLabel(device)}`
        .toLowerCase()
        .includes(q)
    })
    .sort(
      (a, b) =>
        statusRank(a.status) - statusRank(b.status) ||
        a.name.localeCompare(b.name, "id-ID")
    )

  const hasFilters =
    Boolean(q) || statusFilter !== "all" || (group !== "all" && !devices.length)
  const resetFilters = () => {
    setSearch("")
    setStatusFilter("all")
    if (visibleDevices.length === 0 && group !== "all") onGroupChange("all")
  }

  const chipClass = (active: boolean, isAlarm = false) =>
    `inline-flex min-h-7 cursor-pointer items-center gap-1 border px-2 font-mono text-[10px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
      active
        ? isAlarm
          ? "border-destructive bg-destructive text-destructive-foreground"
          : "border-border bg-primary text-primary-foreground"
        : isAlarm
          ? "border-destructive/70 bg-destructive/10 text-destructive hover:bg-destructive/20"
          : "border-border/60 bg-background text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
    }`

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!inDialog && (
        <div className="flex items-center justify-between gap-2 border-b-2 border-border bg-muted px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Server
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="truncate font-mono text-[11px] font-bold tracking-[0.12em] uppercase">
              Devices ({visibleDevices.length})
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {downCount > 0 && (
              <span className="bg-destructive px-1.5 py-0.5 font-mono text-[10px] font-bold text-destructive-foreground tabular-nums">
                {downCount} down
              </span>
            )}
            {onCollapse && (
              <button
                aria-label="Sembunyikan panel device"
                className="inline-flex size-7 cursor-pointer items-center justify-center border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={onCollapse}
                title="Sembunyikan panel device"
                type="button"
              >
                <PanelLeftClose aria-hidden="true" className="size-4" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2 border-b-2 border-border/80 bg-card p-2.5">
        <label className="relative block">
          <span className="sr-only">Cari device</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground"
          />
          <input
            className="h-9 w-full border-2 border-border bg-background pr-8 pl-8 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama, IP, CID…"
            type="search"
            value={search}
          />
          {search && (
            <button
              aria-label="Hapus pencarian device"
              className="absolute top-1 right-1 inline-flex size-7 cursor-pointer items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setSearch("")}
              type="button"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </label>

        {groupOptions.length > 0 && (
          <label className="block">
            <span className="sr-only">Filter group corporate</span>
            <select
              aria-label="Filter group corporate"
              className="h-8 w-full cursor-pointer border border-border bg-background px-2 font-mono text-[11px] font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onChange={(event) => onGroupChange(event.target.value)}
              value={group}
            >
              <option value="all">Semua group ({devices.length})</option>
              <option value="none">Tanpa group</option>
              {groupOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <div
          aria-label="Filter status device"
          className="flex flex-wrap gap-1"
          role="group"
        >
          <button
            aria-pressed={statusFilter === "all"}
            className={chipClass(statusFilter === "all")}
            onClick={() => setStatusFilter("all")}
            type="button"
          >
            All <span className="tabular-nums">{visibleDevices.length}</span>
          </button>
          {downCount > 0 && (
            <button
              aria-pressed={statusFilter === "down"}
              className={chipClass(statusFilter === "down", true)}
              onClick={() => setStatusFilter("down")}
              type="button"
            >
              Down <span className="tabular-nums">{downCount}</span>
            </button>
          )}
          <button
            aria-pressed={statusFilter === "up"}
            className={chipClass(statusFilter === "up")}
            onClick={() => setStatusFilter("up")}
            type="button"
          >
            Up <span className="tabular-nums">{upCount}</span>
          </button>
          {unknownCount > 0 && (
            <button
              aria-pressed={statusFilter === "unknown"}
              className={chipClass(statusFilter === "unknown")}
              onClick={() => setStatusFilter("unknown")}
              type="button"
            >
              N/A <span className="tabular-nums">{unknownCount}</span>
            </button>
          )}
        </div>
      </div>

      <div
        className={
          inDialog
            ? "max-h-[58dvh] overflow-y-auto"
            : "max-h-[calc(100svh-19rem)] min-h-[200px] overflow-y-auto"
        }
      >
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
            <p className="font-mono text-xs text-muted-foreground">
              {visibleDevices.length === 0
                ? "Tidak ada device pada group ini."
                : "Device tidak ditemukan."}
            </p>
            {(hasFilters || group !== "all") && (
              <button
                className="min-h-8 cursor-pointer border border-border bg-background px-2.5 font-mono text-[11px] font-semibold text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                onClick={resetFilters}
                type="button"
              >
                Reset filter
              </button>
            )}
          </div>
        ) : (
          <ul aria-label="Daftar device" className="divide-y divide-border/25">
            {filtered.map((device) => {
              const active = device.id === targetId
              const host = deviceHost(device)
              const corp = device.corporate_id
                ? corporateNames[device.corporate_id]
                : null
              const seen = relativeShort(device.lastSeen)
              const badgeClass = stateBadgeClass(device.status)
              const stripeClass = active
                ? "shadow-[inset_4px_0_0_0_var(--primary)] bg-primary/[0.12]"
                : device.status === "down"
                  ? "shadow-[inset_4px_0_0_0_var(--destructive)] bg-destructive/[0.06]"
                  : "hover:bg-muted/70"

              return (
                <li key={device.id}>
                  <button
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full cursor-pointer flex-col gap-1 px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset ${stripeClass}`}
                    onClick={() => onSelectDevice(device.id)}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs font-bold text-foreground">
                        {device.name}
                      </span>
                      <span
                        className={`shrink-0 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${badgeClass}`}
                      >
                        {deviceStatusLabel(device.status)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
                      <span className="min-w-0 truncate">
                        {host || "—"}
                      </span>
                      <span className="shrink-0 border border-border/50 px-1 text-[9px] font-semibold uppercase">
                        {deviceKindLabel(device)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
                      <span className="min-w-0 truncate">
                        {!device.enabled
                          ? "Nonaktif"
                          : active && alarmCount > 0
                            ? `${alarmCount} sensor bermasalah`
                            : device.circuit_id || corp || "Aktif"}
                      </span>
                      <span className="shrink-0">
                        {seen ?? "Belum ada"}
                      </span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border/50 bg-muted/40 px-3 py-1.5 font-mono text-[10px] text-muted-foreground tabular-nums">
        <span>
          {filtered.length}/{devices.length} device
        </span>
        {devices.filter((d) => d.status === "down").length > 0 ? (
          <span className="font-semibold text-destructive">
            {devices.filter((d) => d.status === "down").length} offline
          </span>
        ) : (
          <span>Semua aktif</span>
        )}
      </div>
    </div>
  )
}

export function DeviceRail({
  devices,
  visibleDevices,
  targetId,
  group,
  groupOptions,
  corporateNames,
  alarmCount,
  onGroupChange,
  onSelectDevice,
  onCollapse,
}: {
  devices: Device[]
  visibleDevices: Device[]
  targetId: string
  group: string
  groupOptions: { id: string; name: string }[]
  corporateNames: Record<string, string>
  alarmCount: number
  onGroupChange: (next: string) => void
  onSelectDevice: (id: string) => void
  onCollapse: () => void
}) {
  return (
    <aside
      aria-label="Daftar device"
      className="hidden w-[272px] shrink-0 lg:sticky lg:top-6 lg:block"
    >
      <div className="overflow-hidden border-2 border-border bg-card shadow-brutal-sm">
        <DevicePanel
          alarmCount={alarmCount}
          corporateNames={corporateNames}
          devices={devices}
          group={group}
          groupOptions={groupOptions}
          onCollapse={onCollapse}
          onGroupChange={onGroupChange}
          onSelectDevice={onSelectDevice}
          targetId={targetId}
          visibleDevices={visibleDevices}
        />
      </div>
    </aside>
  )
}

export function MobileDeviceSwitcher({
  devices,
  visibleDevices,
  selectedDevice,
  targetId,
  group,
  groupOptions,
  corporateNames,
  alarmCount,
  onGroupChange,
  onSelectDevice,
}: {
  devices: Device[]
  visibleDevices: Device[]
  selectedDevice?: Device
  targetId: string
  group: string
  groupOptions: { id: string; name: string }[]
  corporateNames: Record<string, string>
  alarmCount: number
  onGroupChange: (next: string) => void
  onSelectDevice: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const fleetDown = devices.filter((d) => d.status === "down").length

  return (
    <div className="lg:hidden">
      <button
        className="flex w-full cursor-pointer items-center justify-between gap-3 border-2 border-border bg-card px-3.5 py-2.5 text-left shadow-brutal-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={() => setOpen(true)}
        type="button"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Server
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <div className="min-w-0">
            <p className="font-mono text-[10px] font-bold tracking-[0.14em] text-muted-foreground uppercase">
              Device ({devices.length})
              {fleetDown > 0 ? (
                <span className="ml-1.5 text-destructive">
                  · {fleetDown} down
                </span>
              ) : null}
            </p>
            <p className="truncate text-sm font-bold text-foreground">
              {selectedDevice?.name ?? "Pilih device"}
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 border border-border bg-primary px-2 py-1 font-mono text-[10px] font-bold text-primary-foreground uppercase">
          Ganti
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </span>
      </button>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
          <DialogHeader className="border-b-2 border-border bg-muted px-4 py-3 pr-14">
            <DialogTitle className="text-base">Pilih Device</DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              Cari berdasarkan nama, IP/host, CID, atau filter status.
            </DialogDescription>
          </DialogHeader>
          <DevicePanel
            alarmCount={alarmCount}
            corporateNames={corporateNames}
            devices={devices}
            group={group}
            groupOptions={groupOptions}
            inDialog
            onGroupChange={onGroupChange}
            onSelectDevice={(id) => {
              onSelectDevice(id)
              setOpen(false)
            }}
            targetId={targetId}
            visibleDevices={visibleDevices}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
