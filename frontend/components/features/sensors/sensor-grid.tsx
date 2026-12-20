"use client"

import { useState } from "react"
import { Rows3, Search } from "lucide-react"

import { type Sensor } from "./sensor-types"
import { SensorRow } from "./sensor-row"
import { sensorSections, sectionFor } from "./sensor-types"

export function SensorGrid({
  sensors,
  staleAfterMs,
  onSelect,
}: {
  sensors: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  const [query, setQuery] = useState("")
  const [group, setGroup] = useState("all")
  const [status, setStatus] = useState("all")
  const [compact, setCompact] = useState(false)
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
  // Interfaces read as one block per port: the port name is the heading, the
  // traffic/optical/temperature rows sit beneath it. Other groups keep the
  // generic section heading.
  const groups: { key: string; label: string; rows: Sensor[] }[] = []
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
      ))
        groups.push({ key: `interfaces|${name}`, label: name, rows: list })
      continue
    }
    groups.push({ key: section.key, label: section.label, rows })
  }
  const picker =
    "h-10 cursor-pointer border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/40 p-3">
        <label className="relative min-w-40 flex-1">
          <span className="sr-only">Cari sensor</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
          />
          <input
            className="h-10 w-full border border-border bg-card pr-3 pl-9 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari sensor atau interface…"
            type="search"
            value={query}
          />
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
        <button
          aria-pressed={compact}
          className={`inline-flex h-10 cursor-pointer items-center gap-2 border px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring ${compact ? "bg-primary text-primary-foreground" : "bg-card"}`}
          onClick={() => setCompact((value) => !value)}
          title="Tampilkan grafik mini dan tinggi baris besar"
          type="button"
        >
          <Rows3 aria-hidden="true" className="size-4" />
          {compact ? "Ringkas" : "Grafik"}
        </button>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {filtered.length}/{sensors.length} sensor
        </span>
      </div>
      <div
        aria-hidden="true"
        className={`hidden ${compact ? "grid-cols-[minmax(240px,1.5fr)_150px_minmax(190px,1fr)_180px]" : "grid-cols-[minmax(220px,1.5fr)_150px_minmax(190px,1fr)_180px]"} gap-3 border-b border-border/40 bg-muted/50 px-3 py-2 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase lg:grid xl:grid-cols-[minmax(240px,1.6fr)_150px_minmax(210px,1fr)_180px_20px]`}
      >
        <span>Status / Sensor</span>
        <span>{compact ? "Tren" : "Periode"}</span>
        <span>Nilai terakhir</span>
        <span className="text-right">Diperbarui</span>
        <span className="hidden xl:block" />
      </div>
      <table className="w-full border-collapse">
        <caption className="sr-only">
          Daftar sensor per bagian. Pilih baris untuk membuka grafik riwayat.
        </caption>
        {groups.map((group) => {
          const rows = group.rows
          return (
            <tbody key={group.key}>
              <tr>
                <th
                  className="sticky top-0 border-y border-border bg-muted px-3 py-1.5 text-left font-mono text-[10px] font-bold tracking-[0.14em] uppercase"
                  colSpan={5}
                  scope="rowgroup"
                >
                  {group.label}
                  <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                    {rows.length}
                  </span>
                </th>
              </tr>
              {rows.map((sensor) => (
                <SensorRow
                  compact={compact}
                  key={sensor.key}
                  onSelect={onSelect}
                  sensor={sensor}
                  staleAfterMs={staleAfterMs}
                />
              ))}
            </tbody>
          )
        })}
      </table>
      {!filtered.length ? (
        <p className="p-8 text-center text-sm text-muted-foreground">
          Tidak ada sensor yang cocok dengan filter.
        </p>
      ) : null}
    </div>
  )
}
