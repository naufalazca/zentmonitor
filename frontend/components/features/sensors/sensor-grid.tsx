"use client"

import { useState } from "react"
import {
  Activity,
  Check,
  ChevronDown,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"

import { SensorPortCard, SensorTileCard } from "./sensor-port-card"
import { SENSOR_ROW_GRID, SensorRow } from "./sensor-row"
import { sensorSections, sectionFor, type Sensor } from "./sensor-types"
import { isAlarmState, resolveSensorState } from "./sensor-ui"
import {
  formatSpeed,
  type InterfaceSpeed,
  type InterfaceStatus,
} from "./use-sensor-board"

type ViewMode = "list" | "grid"

type SensorGroupBlock = {
  key: string
  label: string
  isPort: boolean
  speedLabel?: string
  linkUp?: boolean
  rows: Sensor[]
  downCount: number
  warnCount: number
}

export function SensorGrid({
  sensors,
  staleAfterMs,
  onSelect,
  query: controlledQuery,
  onQueryChange,
  status: controlledStatus,
  onStatusChange,
  viewMode: controlledViewMode,
  onViewModeChange,
  searchPlaceholder = "Cari sensor atau interface…",
  hasInterfaces = false,
  interfaces = [],
  selectedInterfaces = [],
  onToggleInterface,
  onSetInterfaces,
  statuses = [],
  speeds = [],
}: {
  sensors: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
  query?: string
  onQueryChange?: (value: string) => void
  status?: string
  onStatusChange?: (value: string) => void
  viewMode?: ViewMode
  onViewModeChange?: (mode: ViewMode) => void
  searchPlaceholder?: string
  hasInterfaces?: boolean
  interfaces?: [string, string][]
  selectedInterfaces?: string[]
  onToggleInterface?: (id: string) => void
  onSetInterfaces?: (ids: string[]) => void
  statuses?: InterfaceStatus[]
  speeds?: InterfaceSpeed[]
}) {
  const [internalQuery, setInternalQuery] = useState("")
  const [internalStatus, setInternalStatus] = useState("all")
  const [internalViewMode, setInternalViewMode] = useState<ViewMode>("list")
  const [sectionFilter, setSectionFilter] = useState("all")
  const [ifPickerOpen, setIfPickerOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [noDataOpen, setNoDataOpen] = useState(false)

  const query = controlledQuery ?? internalQuery
  const setQuery = onQueryChange ?? setInternalQuery
  const status = controlledStatus ?? internalStatus
  const setStatus = onStatusChange ?? setInternalStatus
  const viewMode = controlledViewMode ?? internalViewMode
  const setViewMode = onViewModeChange ?? setInternalViewMode

  const speedByName = new Map<string, string>()
  for (const item of speeds) {
    speedByName.set(item.label, formatSpeed(item.speed))
  }
  const linkByName = new Map<string, boolean>()
  for (const item of statuses) {
    linkByName.set(item.label, item.up)
  }

  const metaByKey = new Map(
    sensors.map((sensor) => [
      sensor.key,
      resolveSensorState(sensor, staleAfterMs),
    ])
  )

  const totalAlarmCount = sensors.filter((sensor) => {
    const meta = metaByKey.get(sensor.key)
    return meta ? isAlarmState(meta.state) : false
  }).length

  const sectionCounts = sensorSections
    .map((section) => {
      const list = sensors.filter(
        (sensor) => sectionFor(sensor.group) === section.key
      )
      const alarm = list.filter((sensor) => {
        const meta = metaByKey.get(sensor.key)
        return meta ? isAlarmState(meta.state) : false
      }).length
      return { ...section, count: list.length, alarm }
    })
    .filter((section) => section.count > 0)

  const search = query.trim().toLowerCase()
  const filtered = sensors.filter((sensor) => {
    if (sectionFilter !== "all" && sectionFor(sensor.group) !== sectionFilter)
      return false
    const meta = metaByKey.get(sensor.key)
    const state = meta?.state ?? "unknown"
    if (status === "alarm" && !isAlarmState(state)) return false
    if (status === "down" && state !== "down") return false
    if (status === "up" && state !== "up") return false
    if (!search) return true
    return `${sensor.label} ${sensor.section ?? ""} ${sensor.spokenText}`
      .toLowerCase()
      .includes(search)
  })

  if (!sensors.length) return null

  // Separate empty/placeholder rows when browsing normally so active telemetry
  // stays front and center; show them directly if searching or all are empty.
  const canCollapseEmpty = status === "all" && !search
  const activeRows = canCollapseEmpty
    ? filtered.filter((s) => metaByKey.get(s.key)?.state !== "unknown")
    : filtered
  const emptyRows = canCollapseEmpty
    ? filtered.filter((s) => metaByKey.get(s.key)?.state === "unknown")
    : []
  const displayRows = activeRows.length > 0 ? activeRows : filtered
  const showEmptyDrawer = activeRows.length > 0 && emptyRows.length > 0

  const groups: SensorGroupBlock[] = []
  for (const section of sensorSections) {
    const rows = displayRows.filter(
      (sensor) => sectionFor(sensor.group) === section.key
    )
    if (!rows.length) continue
    if (section.key === "interfaces") {
      const byPort = new Map<string, Sensor[]>()
      for (const sensor of rows) {
        const name = sensor.section ?? section.label
        byPort.set(name, [...(byPort.get(name) ?? []), sensor])
      }
      for (const [name, list] of [...byPort].sort(([a], [b]) =>
        a.localeCompare(b, "id-ID")
      )) {
        const downCount = list.filter(
          (s) => metaByKey.get(s.key)?.state === "down"
        ).length
        const warnCount = list.filter((s) => {
          const st = metaByKey.get(s.key)?.state
          return st === "warning" || st === "stale"
        }).length
        groups.push({
          key: `interfaces|${name}`,
          label: name,
          isPort: true,
          speedLabel: speedByName.get(name),
          linkUp: linkByName.get(name),
          rows: list,
          downCount,
          warnCount,
        })
      }
      continue
    }
    const downCount = rows.filter(
      (s) => metaByKey.get(s.key)?.state === "down"
    ).length
    const warnCount = rows.filter((s) => {
      const st = metaByKey.get(s.key)?.state
      return st === "warning" || st === "stale"
    }).length
    groups.push({
      key: section.key,
      label: section.label,
      isPort: false,
      rows,
      downCount,
      warnCount,
    })
  }

  const portGroups = groups.filter((g) => g.isPort)
  const nonPortGroups = groups.filter((g) => !g.isPort)

  const toggleGroup = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const hasFilters =
    Boolean(query.trim()) || sectionFilter !== "all" || status !== "all"
  const resetFilters = () => {
    setQuery("")
    setSectionFilter("all")
    setStatus("all")
  }

  const totalIfDown = statuses.filter((item) => !item.up).length
  const quickBtnClass =
    "min-h-8 cursor-pointer border border-border bg-background px-2.5 font-mono text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

  const pillClass = (active: boolean, isAlarm = false) =>
    `inline-flex min-h-8 cursor-pointer items-center gap-1.5 border px-2.5 font-mono text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
      active
        ? isAlarm
          ? "border-destructive bg-destructive text-destructive-foreground"
          : "border-border bg-primary text-primary-foreground"
        : isAlarm
          ? "border-destructive/80 bg-destructive/10 text-destructive hover:bg-destructive/20"
          : "border-border/70 bg-background text-foreground hover:border-border hover:bg-muted"
    }`

  return (
    <section
      aria-label="Daftar sensor"
      className="border-2 border-border bg-card shadow-brutal-sm"
    >
      {/* Unified Toolbar */}
      <div className="space-y-2.5 border-b-2 border-border bg-muted/40 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 pr-1">
            <Activity
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <h2 className="font-heading text-sm uppercase tracking-wide">
              Daftar Sensor
            </h2>
          </div>

          <label className="relative min-w-44 flex-1">
            <span className="sr-only">Cari sensor</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
            />
            <input
              className="h-9 w-full border-2 border-border bg-background pr-8 pl-8 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              type="search"
              value={query}
            />
            {query && (
              <button
                aria-label="Hapus pencarian sensor"
                className="absolute top-1 right-1 inline-flex size-7 cursor-pointer items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => setQuery("")}
                type="button"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </label>

          {hasInterfaces &&
            interfaces.length > 0 &&
            onToggleInterface &&
            onSetInterfaces && (
              <button
                aria-expanded={ifPickerOpen}
                className={`inline-flex h-9 cursor-pointer items-center gap-1.5 border-2 px-2.5 font-mono text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  ifPickerOpen
                    ? "border-border bg-primary text-primary-foreground"
                    : "border-border bg-background text-foreground hover:bg-muted"
                }`}
                onClick={() => setIfPickerOpen((open) => !open)}
                type="button"
              >
                <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                <span>Interface</span>
                <span className="border border-current/40 px-1 text-[10px] tabular-nums">
                  {selectedInterfaces.length}/{interfaces.length}
                </span>
              </button>
            )}

          <div
            aria-label="Mode tampilan sensor"
            className="inline-flex h-9 shrink-0 border-2 border-border bg-background"
            role="group"
          >
            <button
              aria-pressed={viewMode === "list"}
              className={`inline-flex cursor-pointer items-center gap-1.5 px-2.5 font-mono text-[11px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset ${
                viewMode === "list"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
              onClick={() => setViewMode("list")}
              type="button"
            >
              <List aria-hidden="true" className="size-3.5" />
              <span className="hidden sm:inline">List</span>
            </button>
            <button
              aria-pressed={viewMode === "grid"}
              className={`inline-flex cursor-pointer items-center gap-1.5 border-l-2 border-border px-2.5 font-mono text-[11px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset ${
                viewMode === "grid"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
              onClick={() => setViewMode("grid")}
              type="button"
            >
              <LayoutGrid aria-hidden="true" className="size-3.5" />
              <span className="hidden sm:inline">Grid</span>
            </button>
          </div>
        </div>

        {/* Section & Status Filter Pills (wrapped cleanly, never clipped) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            aria-pressed={sectionFilter === "all" && status === "all"}
            className={pillClass(sectionFilter === "all" && status === "all")}
            onClick={() => {
              setSectionFilter("all")
              setStatus("all")
            }}
            type="button"
          >
            Semua
            <span className="font-normal opacity-80 tabular-nums">
              {sensors.length}
            </span>
          </button>

          {totalAlarmCount > 0 && (
            <button
              aria-pressed={status === "alarm" || status === "down"}
              className={pillClass(
                status === "alarm" || status === "down",
                true
              )}
              onClick={() => {
                if (status === "alarm" || status === "down") {
                  setStatus("all")
                } else {
                  setSectionFilter("all")
                  setStatus("alarm")
                }
              }}
              type="button"
            >
              <span aria-hidden="true" className="size-1.5 bg-current" />
              Alarm
              <span className="tabular-nums">{totalAlarmCount}</span>
            </button>
          )}

          {sectionCounts.map((sec) => {
            const active = sectionFilter === sec.key && status === "all"
            return (
              <button
                aria-pressed={active}
                className={pillClass(active)}
                key={sec.key}
                onClick={() => {
                  setStatus("all")
                  setSectionFilter((cur) =>
                    cur === sec.key ? "all" : sec.key
                  )
                }}
                type="button"
              >
                {sec.label}
                <span className="font-normal opacity-80 tabular-nums">
                  {sec.count}
                </span>
                {sec.alarm > 0 && (
                  <span
                    aria-hidden="true"
                    className="size-1.5 bg-destructive"
                    title={`${sec.alarm} bermasalah`}
                  />
                )}
              </button>
            )
          })}

          <span className="ml-auto font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
            {filtered.length}/{sensors.length} tampil
          </span>
        </div>

        {/* Inline Interface Picker Drawer */}
        {ifPickerOpen &&
          hasInterfaces &&
          interfaces.length > 0 &&
          onToggleInterface &&
          onSetInterfaces && (
            <div className="space-y-2 border-2 border-border bg-card p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    className={quickBtnClass}
                    onClick={() => onSetInterfaces(interfaces.map(([id]) => id))}
                    type="button"
                  >
                    Pilih semua
                  </button>
                  {statuses.length > 0 && (
                    <>
                      <button
                        className={quickBtnClass}
                        onClick={() =>
                          onSetInterfaces(
                            statuses.filter((i) => i.up).map((i) => i.id)
                          )
                        }
                        type="button"
                      >
                        Hanya UP
                      </button>
                      {totalIfDown > 0 && (
                        <button
                          className={quickBtnClass}
                          onClick={() =>
                            onSetInterfaces(
                              statuses.filter((i) => !i.up).map((i) => i.id)
                            )
                          }
                          type="button"
                        >
                          Hanya DOWN ({totalIfDown})
                        </button>
                      )}
                    </>
                  )}
                  <button
                    className={quickBtnClass}
                    onClick={() => onSetInterfaces([])}
                    type="button"
                  >
                    Kosongkan
                  </button>
                </div>
                <button
                  aria-label="Tutup pemilih interface"
                  className="inline-flex size-7 cursor-pointer items-center justify-center border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setIfPickerOpen(false)}
                  type="button"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {interfaces.map(([id, label]) => {
                  const active = selectedInterfaces.includes(id)
                  const st = statuses.find((item) => item.id === id)
                  const sp = speeds.find((item) => item.id === id)
                  return (
                    <button
                      aria-pressed={active}
                      className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 border-2 px-2 py-1 text-left text-xs font-semibold transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                        active
                          ? "border-primary bg-muted text-foreground"
                          : "border-border/60 bg-background text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground"
                      }`}
                      key={id}
                      onClick={() => onToggleInterface(id)}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className={`grid size-3.5 shrink-0 place-items-center border-2 ${
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border/70 bg-background"
                        }`}
                      >
                        {active ? (
                          <Check className="size-2.5" strokeWidth={3} />
                        ) : null}
                      </span>
                      <span className="max-w-44 truncate">{label}</span>
                      {st ? (
                        <span
                          className={`px-1 py-0.5 font-mono text-[9px] font-bold leading-none ${
                            st.up
                              ? "bg-success text-success-foreground"
                              : "bg-destructive text-destructive-foreground"
                          }`}
                        >
                          {st.up ? "UP" : "DOWN"}
                        </span>
                      ) : null}
                      {sp ? (
                        <span className="font-mono text-[10px] font-normal text-muted-foreground tabular-nums">
                          {formatSpeed(sp.speed)}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
      </div>

      {/* Body */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center">
          <p className="text-sm font-semibold text-foreground">
            Tidak ada sensor yang cocok dengan filter saat ini.
          </p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Coba ubah kata kunci pencarian, pilih tab &ldquo;Semua&rdquo;, atau
            hapus filter status.
          </p>
          {hasFilters && (
            <button
              className="min-h-9 cursor-pointer border-2 border-border bg-background px-3 font-mono text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={resetFilters}
              type="button"
            >
              Reset filter
            </button>
          )}
        </div>
      ) : viewMode === "list" ? (
        <div>
          <div
            aria-hidden="true"
            className={`hidden gap-x-3 border-b border-border/50 bg-muted/65 px-3 py-1.5 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase md:grid ${SENSOR_ROW_GRID}`}
          >
            <span>Status</span>
            <span>Sensor</span>
            <span>Nilai terakhir</span>
            <span className="text-right">Tren 30 mnt</span>
            <span className="text-right">Update</span>
            <span className="hidden xl:block" />
          </div>

          {groups.map((item) => {
            const isCollapsed = collapsed.has(item.key)
            return (
              <div key={item.key}>
                <button
                  aria-expanded={!isCollapsed}
                  className="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 border-y border-border/60 bg-muted/80 px-3 py-1.5 text-left font-mono text-[10px] font-bold tracking-[0.12em] uppercase transition-colors first:border-t-0 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                  onClick={() => toggleGroup(item.key)}
                  type="button"
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    <ChevronDown
                      aria-hidden="true"
                      className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${
                        isCollapsed ? "-rotate-90" : ""
                      }`}
                    />
                    <span className="truncate text-foreground">
                      {item.isPort ? `Port · ${item.label}` : item.label}
                    </span>
                    {item.speedLabel ? (
                      <span className="font-normal tracking-normal text-muted-foreground tabular-nums">
                        · {item.speedLabel}
                      </span>
                    ) : null}
                    <span className="font-normal tracking-normal text-muted-foreground tabular-nums">
                      ({item.rows.length})
                    </span>
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5">
                    {item.downCount > 0 ? (
                      <span className="bg-destructive px-1.5 py-0.5 text-[10px] font-bold tracking-normal text-destructive-foreground tabular-nums">
                        {item.downCount} down
                      </span>
                    ) : item.warnCount > 0 ? (
                      <span className="bg-warning px-1.5 py-0.5 text-[10px] font-bold tracking-normal text-warning-foreground tabular-nums">
                        {item.warnCount} warn
                      </span>
                    ) : item.isPort && item.linkUp !== undefined ? (
                      <span
                        className={`px-1.5 py-0.5 text-[9px] font-bold tracking-normal ${
                          item.linkUp
                            ? "bg-success text-success-foreground"
                            : "bg-destructive text-destructive-foreground"
                        }`}
                      >
                        {item.linkUp ? "LINK UP" : "LINK DOWN"}
                      </span>
                    ) : null}
                  </span>
                </button>

                {!isCollapsed && (
                  <ul>
                    {item.rows.map((sensor) => (
                      <SensorRow
                        hideLinkSpeed={Boolean(item.isPort && item.speedLabel)}
                        hideSection={item.isPort}
                        key={sensor.key}
                        onSelect={onSelect}
                        sensor={sensor}
                        staleAfterMs={staleAfterMs}
                      />
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="space-y-5 p-3 sm:p-4">
          {portGroups.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="font-mono text-[10px] font-bold tracking-[0.16em] text-muted-foreground uppercase">
                Interfaces · Kartu Per Port ({portGroups.length})
              </h3>
              <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(250px,1fr))]">
                {portGroups.map((port) => (
                  <SensorPortCard
                    key={port.key}
                    linkUp={port.linkUp}
                    onSelect={onSelect}
                    portName={port.label}
                    rows={port.rows}
                    speedLabel={port.speedLabel}
                    staleAfterMs={staleAfterMs}
                  />
                ))}
              </div>
            </div>
          )}

          {nonPortGroups.map((group) => (
            <div className="space-y-2.5" key={group.key}>
              <h3 className="font-mono text-[10px] font-bold tracking-[0.16em] text-muted-foreground uppercase">
                {group.label} ({group.rows.length})
              </h3>
              <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(215px,1fr))]">
                {group.rows.map((sensor) => (
                  <SensorTileCard
                    key={sensor.key}
                    onSelect={onSelect}
                    sensor={sensor}
                    staleAfterMs={staleAfterMs}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Collapsed "Tanpa Data" Drawer */}
      {showEmptyDrawer && (
        <div className="border-t-2 border-border/70">
          <button
            aria-expanded={noDataOpen}
            className="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 bg-muted/50 px-3 py-1.5 text-left font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            onClick={() => setNoDataOpen((open) => !open)}
            type="button"
          >
            <span className="flex items-center gap-2">
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 transition-transform ${
                  noDataOpen ? "" : "-rotate-90"
                }`}
              />
              <span>Tanpa data ({emptyRows.length})</span>
            </span>
            <span className="font-normal tracking-normal normal-case">
              {noDataOpen ? "Sembunyikan" : "Tampilkan"}
            </span>
          </button>

          {noDataOpen && (
            <ul>
              {emptyRows.map((sensor) => (
                <SensorRow
                  key={sensor.key}
                  onSelect={onSelect}
                  sensor={sensor}
                  staleAfterMs={staleAfterMs}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
