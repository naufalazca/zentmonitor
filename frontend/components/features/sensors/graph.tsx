"use client"

import { useCallback, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

import { formatTime } from "./chart-utils"
import { SensorDialog } from "./sensor-dialog"
import { SensorGrid } from "./sensor-grid"
import { SensorMasthead } from "./sensor-masthead"
import { SensorOverview } from "./sensor-overview"
import { SensorToolbar } from "./sensor-toolbar"
import { type Sensor } from "./sensor-types"
import { TrafficExportBar } from "./traffic-export-bar"
import { useSensorBoard } from "./use-sensor-board"

function SensorBoardSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4">
      <span className="sr-only">Memuat data sensor…</span>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((slot) => (
          <div
            className="h-44 animate-pulse border-2 border-border/60 bg-card p-4"
            key={slot}
          />
        ))}
      </div>
      <div className="h-64 animate-pulse border-2 border-border/60 bg-card" />
    </div>
  )
}

export function Graph() {
  const [selectedSensor, setSelectedSensor] = useState<Sensor | null>(null)
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [exportOpen, setExportOpen] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const board = useSensorBoard({
    onuSearch: query,
    paused: selectedSensor !== null,
  })

  const groupLabel =
    board.group === "all"
      ? "Semua group"
      : board.group === "none"
        ? "Tanpa group"
        : (board.corporateNames[board.group] ?? "Group")

  const alarmCount = board.sensors.filter(
    (sensor) => sensor.status === "down"
  ).length

  const handleSelectDevice = useCallback(
    (nextId: string) => {
      setSelectedSensor(null)
      setQuery("")
      setStatusFilter("all")
      setExportOpen(false)
      board.selectDevice(nextId)
    },
    [board]
  )

  const handleFilterAlarms = useCallback(() => {
    setStatusFilter("down")
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [])

  const canExport = board.hasTraffic && board.interfaces.length > 0

  return (
    <div className="space-y-4">
      <SensorMasthead
        availableGroupCount={board.availableGroups.length}
        canExport={canExport}
        device={board.selectedDevice}
        exportOpen={exportOpen}
        groupLabel={groupLabel}
        interfaceCount={board.interfaces.length}
        lastUpdatedAt={board.lastUpdatedAt}
        loading={board.loading}
        onRefresh={board.refresh}
        onToggleExport={() => setExportOpen((value) => !value)}
        refreshing={board.refreshing}
      />

      {exportOpen && canExport && (
        <TrafficExportBar
          deviceName={board.selectedDevice?.name}
          onClose={() => setExportOpen(false)}
          selectedInterfaces={board.selectedInterfaces}
          targetId={board.targetId}
          totalInterfaces={board.interfaces.length}
        />
      )}

      {board.error && (
        <Alert
          className="flex flex-wrap items-center justify-between gap-3"
          variant="destructive"
        >
          <span>
            {board.error}
            {board.stale && board.lastUpdatedAt
              ? ` Menampilkan data terakhir (${formatTime(Date.parse(board.lastUpdatedAt))} WIB).`
              : board.stale
                ? " Menampilkan data lama."
                : ""}
          </span>
          <Button
            className="min-h-8 shrink-0"
            onClick={board.refresh}
            size="sm"
            variant="outline"
          >
            Coba lagi
          </Button>
        </Alert>
      )}

      <SensorToolbar
        alarmCount={alarmCount}
        devices={board.visibleDevices}
        group={board.group}
        groupOptions={board.groupOptions}
        hasInterfaces={board.hasInterfaces}
        interfaces={board.interfaces}
        onFilterAlarms={handleFilterAlarms}
        onGroupChange={board.setGroup}
        onSelectDevice={handleSelectDevice}
        onSetInterfaces={board.setInterfaceSelection}
        onToggleInterface={board.toggleInterface}
        selectedInterfaces={board.selectedInterfaces}
        selectedStatuses={board.selectedStatuses}
        speeds={board.speeds}
        statuses={board.statuses}
        targetId={board.targetId}
      />

      {board.loading ? (
        <SensorBoardSkeleton />
      ) : board.sensors.length > 0 ? (
        <>
          <SensorOverview
            onSelect={setSelectedSensor}
            sensors={board.sensors}
            staleAfterMs={board.staleAfterMs}
          />
          <div className="scroll-mt-4" id="sensor-list" ref={listRef}>
            <SensorGrid
              onQueryChange={setQuery}
              onSelect={setSelectedSensor}
              onStatusChange={setStatusFilter}
              query={query}
              searchPlaceholder={
                board.hasOlt
                  ? "Cari sensor, interface, atau ONU…"
                  : "Cari sensor atau interface…"
              }
              sensors={board.sensors}
              staleAfterMs={board.staleAfterMs}
              status={statusFilter}
            />
          </div>
        </>
      ) : board.error ? null : (
        <section className="flex min-h-[200px] flex-col items-center justify-center gap-2 border-2 border-border bg-card px-5 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            {board.devices.length === 0
              ? "Belum ada device yang terdaftar."
              : board.availableGroups.length === 0
                ? "Belum ada sensor tersedia untuk device ini."
                : query.trim()
                  ? "Tidak ada sensor yang cocok dengan pencarian."
                  : "Tidak ada sensor yang cocok dengan pilihan interface."}
          </p>
          <p className="max-w-md text-xs text-muted-foreground">
            {board.devices.length === 0
              ? "Tambahkan device terlebih dahulu pada halaman manajemen device."
              : board.availableGroups.length === 0
                ? "Pastikan poller sudah berjalan atau pilih device lain."
                : query.trim()
                  ? "Ubah kata kunci atau hapus pencarian untuk melihat kembali semua sensor."
                  : "Aktifkan kembali salah satu interface pada filter di atas untuk menampilkan datanya."}
          </p>
          {query.trim() ? (
            <Button
              className="mt-2 min-h-9"
              onClick={() => setQuery("")}
              size="sm"
              variant="outline"
            >
              Hapus pencarian
            </Button>
          ) : board.hasInterfaces &&
            board.interfaces.length > 0 &&
            board.selectedInterfaces.length === 0 ? (
            <Button
              className="mt-2 min-h-9"
              onClick={() =>
                board.setInterfaceSelection(
                  board.interfaces.map(([id]) => id)
                )
              }
              size="sm"
              variant="outline"
            >
              Tampilkan semua interface
            </Button>
          ) : null}
        </section>
      )}

      <SensorDialog
        createdAt={board.selectedDevice?.created_at}
        key={selectedSensor?.key ?? "none"}
        onClose={() => setSelectedSensor(null)}
        resolver={board.resolver}
        sensor={selectedSensor}
        targetId={board.targetId}
      />
    </div>
  )
}
