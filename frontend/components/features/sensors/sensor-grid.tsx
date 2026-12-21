"use client"

import { useState } from "react"
import { Activity, ChevronDown, Search, X } from "lucide-react"

import { sensorSections, sectionFor, type Sensor } from "./sensor-types"
import { SensorRow } from "./sensor-row"

export function SensorGrid({
  sensors,
  staleAfterMs,
  onSelect,
  query: controlledQuery,
  onQueryChange,
  status: controlledStatus,
  onStatusChange,
  searchPlaceholder = "Cari sensor atau interface…",
}: {
  sensors: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
  query?: string
  onQueryChange?: (value: string) => void
  status?: string
  onStatusChange?: (value: string) => void
  searchPlaceholder?: string
}) {
  const [internalQuery, setInternalQuery] = useState("")
  const [internalStatus, setInternalStatus] = useState("all")
  const [group, setGroup] = useState("all")
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())

  const query = controlledQuery ?? internalQuery
  const setQuery = onQueryChange ?? setInternalQuery
  const status = controlledStatus ?? internalStatus
  const setStatus = onStatusChange ?? setInternalStatus

  const sections = sensorSections.filter((section) =>
    sensors.some((sensor) => sectionFor(sensor.group) === section.key)
  )

  const search = query.trim().toLowerCase()
  const filtered = sensors.filter((sensor) => {
    if (group !== "all" && sectionFor(sensor.group) !== group) return false
    const down = sensor.status === "down"
    if (status === "down" && !down) return false
    if (status === "up" && down) return false
    return (
      !search ||
      `${sensor.label} ${sensor.section ?? ""} ${sensor.spokenText}`
        .toLowerCase()
        .includes(search)
    )
  })

  if (!sensors.length) return null

  const groups: { key: string; label: string; rows: Sensor[]; downCount: number }[] = []
  for (const section of sensorSections) {
    const rows = filtered.filter(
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
        groups.push({
          key: `interfaces|${name}`,
          label: name,
          rows: list,
          downCount: list.filter((s) => s.status === "down").length,
        })
      }
      continue
    }
    groups.push({
      key: section.key,
      label: section.label,
      rows,
      downCount: rows.filter((s) => s.status === "down").length,
    })
  }

  const toggleGroup = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const hasFilters = Boolean(query.trim()) || group !== "all" || status !== "all"
  const resetFilters = () => {
    setQuery("")
    setGroup("all")
    setStatus("all")
  }

  const picker =
    "h-10 cursor-pointer border-2 border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  const headerGridClass =
    "lg:grid-cols-[minmax(240px,1.6fr)_minmax(210px,1fr)_172px] xl:grid-cols-[minmax(260px,1.7fr)_minmax(230px,1fr)_172px_20px]"

  return (
    <section className="border-2 border-border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b-2 border-border bg-muted/40 p-3">
        <div className="flex items-center gap-2 pr-1">
          <Activity aria-hidden="true" className="size-4 text-muted-foreground" />
          <h2 className="font-heading text-sm uppercase tracking-wide">
            Daftar Sensor
          </h2>
        </div>

        <label className="relative min-w-44 flex-1">
          <span className="sr-only">Cari sensor</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
          />
          <input
            className="h-10 w-full border-2 border-border bg-background pr-9 pl-9 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:text-sm"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchPlaceholder}
            type="search"
            value={query}
          />
          {query ? (
            <button
              aria-label="Hapus pencarian"
              className="absolute top-1.5 right-1.5 inline-flex size-7 cursor-pointer items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setQuery("")}
              type="button"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
        </label>

        <label>
          <span className="sr-only">Filter grup sensor</span>
          <select
            className={picker}
            onChange={(event) => setGroup(event.target.value)}
            value={group}
          >
            <option value="all">Semua grup</option>
            {sections.map((section) => (
              <option key={section.key} value={section.key}>
                {section.label}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="sr-only">Filter status sensor</span>
          <select
            className={picker}
            onChange={(event) => setStatus(event.target.value)}
            value={status}
          >
            <option value="all">Semua status</option>
            <option value="up">Up / normal</option>
            <option value="down">Down / alarm</option>
          </select>
        </label>

        <span className="ml-auto font-mono text-xs font-semibold text-muted-foreground tabular-nums">
          {filtered.length}/{sensors.length} sensor
        </span>
      </div>

      <div
        aria-hidden="true"
        className={`hidden gap-3 border-b border-border/50 bg-muted/60 px-3 py-2 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase lg:grid ${headerGridClass}`}
      >
        <span>Status / Sensor</span>
        <span>Nilai terakhir</span>
        <span className="text-right">Diperbarui</span>
        <span className="hidden xl:block" />
      </div>

      {filtered.length ? (
        <table className="w-full border-collapse">
          <caption className="sr-only">
            Daftar sensor per bagian. Pilih baris untuk membuka grafik riwayat.
          </caption>
          {groups.map((item) => {
            const isCollapsed = collapsed.has(item.key)
            return (
              <tbody key={item.key}>
                <tr>
                  <th
                    className="border-y border-border/70 bg-muted/80 p-0 text-left"
                    colSpan={5}
                    scope="rowgroup"
                  >
                    <button
                      aria-expanded={!isCollapsed}
                      className="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 font-mono text-[10px] font-bold tracking-[0.14em] uppercase transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                      onClick={() => toggleGroup(item.key)}
                      type="button"
                    >
                      <span className="flex items-center gap-2">
                        <ChevronDown
                          aria-hidden="true"
                          className={`size-3.5 text-muted-foreground transition-transform ${isCollapsed ? "-rotate-90" : ""}`}
                        />
                        <span>{item.label}</span>
                        <span className="font-normal text-muted-foreground tabular-nums">
                          {item.rows.length}
                        </span>
                      </span>
                      {item.downCount > 0 ? (
                        <span className="bg-destructive px-1.5 py-0.5 text-[10px] font-bold tracking-normal text-destructive-foreground tabular-nums">
                          {item.downCount} down
                        </span>
                      ) : null}
                    </button>
                  </th>
                </tr>
                {!isCollapsed
                  ? item.rows.map((sensor) => (
                      <SensorRow
                        key={sensor.key}
                        onSelect={onSelect}
                        sensor={sensor}
                        staleAfterMs={staleAfterMs}
                      />
                    ))
                  : null}
              </tbody>
            )
          })}
        </table>
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            Tidak ada sensor yang cocok dengan filter saat ini.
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
      )}
    </section>
  )
}
