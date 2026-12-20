"use client"

import type { ReactNode } from "react"
import {
  CircleAlert,
  RefreshCw,
  Server,
} from "lucide-react"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { IncidentForm } from "@/components/features/incidents/incident-form"
import type {
  AvailabilityReport,
  AvailabilitySegment,
  TargetAvailability,
} from "@/lib/api"
import { AvailabilityCalendar } from "./availability-calendar"
import { BoardSkeleton } from "./availability-board-skeleton"
import { DailyTable } from "./availability-daily-table"
import { Hero } from "./availability-hero"
import { IncidentJournal } from "./availability-incident-journal"

interface FiltersProps {
  loading: boolean
  error: string
  report: AvailabilityReport | null
  monthOffset: number
  setMonthOffset: (value: number) => void
  group: string
  setGroup: (value: string) => void
  selected: TargetAvailability | null
  setSelectedId: (value: string | null) => void
  filtered: TargetAvailability[]
  corporateNames: Record<string, string>
  months: Array<{ offset: number; label: string }>
  monthItems: Record<string, string>
  deviceItems: Record<string, string>
  monthLabel: string
  timezone: string
  editable: boolean
  prefill: { targetId: string; startedAt: string; endedAt: string } | null
  prefillOpen: boolean
  setPrefillOpen: (open: boolean) => void
  setPrefill: (value: { targetId: string; startedAt: string; endedAt: string } | null) => void
  load: () => void
  record: (segment: AvailabilitySegment) => void
}

function FilterField({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: ReactNode
}) {
  return (
    <div className="min-w-0">
      <label
        className="mb-1.5 block font-mono text-[11px] font-bold tracking-wider text-muted-foreground uppercase"
        htmlFor={id}
      >
        {label}
      </label>
      {children}
    </div>
  )
}

export function Filters({
  loading,
  error,
  report,
  monthOffset,
  setMonthOffset,
  group,
  setGroup,
  selected,
  setSelectedId,
  filtered,
  corporateNames,
  months,
  monthItems,
  deviceItems,
  monthLabel,
  timezone,
  editable,
  prefill,
  prefillOpen,
  setPrefillOpen,
  setPrefill,
  load,
  record,
}: FiltersProps) {
  const devices = report?.devices ?? []
  const groupItems = {
    all: "Semua group",
    none: "Tanpa group",
    ...corporateNames,
  }

  return (
    <>
      <section
        aria-label="Filter laporan ketersediaan"
        className="border-2 border-border bg-card shadow-brutal"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border bg-tone-yellow px-4 py-2.5 text-tone-ink">
          <p className="font-mono text-[11px] font-bold tracking-[0.18em] uppercase">
            Kendali laporan
          </p>
          <p className="font-mono text-[11px] font-medium">
            {monthLabel} · {report?.days.length ?? 0} hari · {timezone}
          </p>
        </div>
        <div className="grid items-end gap-4 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(180px,0.8fr)_minmax(200px,1fr)_minmax(240px,1.4fr)_auto]">
          <FilterField id="availability-month" label="Periode">
            <Select
              items={monthItems}
              onValueChange={(value) => value && setMonthOffset(Number(value))}
              value={String(monthOffset)}
            >
              <SelectTrigger
                aria-label="Pilih bulan"
                className="min-h-11 w-full min-w-0"
                id="availability-month"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {months.map((month) => (
                  <SelectItem key={month.offset} value={String(month.offset)}>
                    {month.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField id="availability-group" label="Group">
            <Select
              items={groupItems}
              onValueChange={(value) => {
                if (value) {
                  setGroup(value)
                  setSelectedId(null)
                }
              }}
              value={group}
            >
              <SelectTrigger
                aria-label="Pilih group"
                className="min-h-11 w-full min-w-0"
                id="availability-group"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua group</SelectItem>
                <SelectItem value="none">Tanpa group</SelectItem>
                {Object.entries(corporateNames)
                  .sort(([, a], [, b]) => a.localeCompare(b))
                  .map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField
            id="availability-device"
            label={`Device · ${filtered.length} tersedia`}
          >
            <Select
              items={deviceItems}
              onValueChange={(value) => value && setSelectedId(value)}
              value={selected?.target_id ?? ""}
            >
              <SelectTrigger
                aria-label="Pilih device"
                className="min-h-11 w-full min-w-0"
                disabled={!selected}
                id="availability-device"
              >
                <SelectValue placeholder="Tidak ada device" />
              </SelectTrigger>
              <SelectContent>
                {filtered.map((device) => (
                  <SelectItem key={device.target_id} value={device.target_id}>
                    {device.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterField>
          <Button
            className="min-h-11 w-full sm:w-auto"
            disabled={loading}
            onClick={() => void load()}
            variant="outline"
          >
            <RefreshCw
              aria-hidden="true"
              className={loading ? "animate-spin" : ""}
            />
            {loading ? "Memuat…" : "Muat ulang"}
          </Button>
        </div>
      </section>

      {error ? (
        <Alert
          className="flex flex-wrap items-center justify-between gap-3"
          variant="destructive"
        >
          <span>
            {error}
            {report ? " — menampilkan data sebelumnya." : ""}
          </span>
          <Button
            className="min-h-11"
            disabled={loading}
            onClick={() => void load()}
            size="sm"
            variant="outline"
          >
            Coba lagi
          </Button>
        </Alert>
      ) : null}

      {!report ? (
        loading ? (
          <BoardSkeleton />
        ) : (
          <section className="border-2 border-dashed border-border bg-card p-10 text-center">
            <CircleAlert
              aria-hidden="true"
              className="mx-auto size-8 text-destructive"
            />
            <p className="mt-3 font-semibold">
              Data ketersediaan belum tersedia
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Gunakan tombol Coba lagi untuk memuat ulang laporan.
            </p>
          </section>
        )
      ) : devices.length === 0 ? (
        <section className="border-2 border-dashed border-border bg-card p-10 text-center">
          <Server
            aria-hidden="true"
            className="mx-auto size-8 text-muted-foreground"
          />
          <p className="mt-3 font-semibold">Belum ada device</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Tidak ada device dalam cakupan saat ini.
          </p>
        </section>
      ) : (
        <div
          aria-busy={loading}
          className={`space-y-6 transition-opacity duration-150 ${loading ? "opacity-50" : "opacity-100"}`}
        >
          <p aria-live="polite" className="sr-only">
            {loading
              ? "Memuat data ketersediaan terbaru"
              : "Data ketersediaan selesai dimuat"}
          </p>
          {selected ? (
            <>
              <Hero row={selected} />
              <AvailabilityCalendar
                editable={editable}
                key={`${selected.target_id}-${report.from}`}
                onRecord={record}
                row={selected}
              />
              <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(360px,5fr)]">
                <IncidentJournal
                  editable={editable}
                  onRecord={record}
                  report={report}
                  row={selected}
                />
                <DailyTable row={selected} />
              </div>
            </>
          ) : (
            <section className="border-2 border-dashed border-border bg-card p-10 text-center">
              <Server
                aria-hidden="true"
                className="mx-auto size-8 text-muted-foreground"
              />
              <p className="mt-3 font-semibold">
                Tidak ada device pada group ini
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Pilih group lain untuk melihat laporan ketersediaan.
              </p>
            </section>
          )}
        </div>
      )}

      <Dialog
        open={prefillOpen}
        onOpenChange={setPrefillOpen}
        onOpenChangeComplete={(open) => !open && setPrefill(null)}
      >
        <DialogContent
          className="max-h-[90vh] sm:max-w-lg"
          key={prefill ? `${prefill.targetId}-${prefill.startedAt}` : "closed"}
        >
          <DialogHeader>
            <DialogTitle>Catat RFO</DialogTitle>
            <DialogDescription>
              Lengkapi penyebab gangguan untuk rentang yang sudah terdeteksi
              otomatis.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-1 max-h-[64vh] overflow-y-auto px-1">
            {prefill ? (
              <IncidentForm
                targetId={prefill.targetId}
                preFill={{
                  startedAt: prefill.startedAt,
                  endedAt: prefill.endedAt,
                }}
                onCancel={() => setPrefillOpen(false)}
                onSaved={() => {
                  setPrefillOpen(false)
                  void load()
                }}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
