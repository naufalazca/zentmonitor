"use client"

import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import {
  formatDateRangeLabel,
  formatDateShort,
  formatMonthHeading,
  MAX_REQUEST_DAYS,
  parseLocalDate,
  rangeDayCount,
  todayLocalInput,
} from "@/components/features/incidents/incident-utils"
import { cn } from "@/lib/utils"

const WEEKDAYS = ["SEN", "SEL", "RAB", "KAM", "JUM", "SAB", "MIN"]

function formatYmd(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

function buildMonthCells(year: number, monthIndex: number): (string | null)[] {
  const firstDay = new Date(year, monthIndex, 1).getDay()
  // Monday-first grid offset (Sun=0 -> 6, Mon=1 -> 0, ...)
  const leadingBlanks = (firstDay + 6) % 7
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const cells: (string | null)[] = Array.from(
    { length: leadingBlanks },
    () => null
  )
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(formatYmd(year, monthIndex, day))
  }
  return cells
}

export function IncidentDateRangePicker({
  startDate,
  endDate,
  onChange,
  disabled = false,
}: {
  startDate: string
  endDate: string
  onChange: (range: { startDate: string; endDate: string }) => void
  disabled?: boolean
}) {
  const today = todayLocalInput()
  const todayDate = parseLocalDate(today)
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(() => parseLocalDate(endDate).getFullYear())
  const [viewMonth, setViewMonth] = useState(() => parseLocalDate(endDate).getMonth())
  const [draftStart, setDraftStart] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (nextOpen) {
      const anchor = parseLocalDate(endDate)
      setViewYear(anchor.getFullYear())
      setViewMonth(anchor.getMonth())
      setDraftStart(null)
      setHovered(null)
    }
  }

  const cells = useMemo(
    () => buildMonthCells(viewYear, viewMonth),
    [viewYear, viewMonth]
  )

  const canGoNext =
    viewYear < todayDate.getFullYear() ||
    (viewYear === todayDate.getFullYear() && viewMonth < todayDate.getMonth())

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  // Active preview bounds while user picks the 2nd date.
  const previewStart =
    draftStart && hovered
      ? draftStart <= hovered
        ? draftStart
        : hovered
      : draftStart
        ? draftStart
        : startDate
  const previewEnd =
    draftStart && hovered
      ? draftStart <= hovered
        ? hovered
        : draftStart
      : draftStart
        ? draftStart
        : endDate

  const handleDayClick = (date: string) => {
    if (draftStart === null) {
      setDraftStart(date)
      setHovered(date)
      return
    }
    const nextStart = draftStart <= date ? draftStart : date
    const nextEnd = draftStart <= date ? date : draftStart
    setDraftStart(null)
    setHovered(null)
    setOpen(false)
    onChange({ startDate: nextStart, endDate: nextEnd })
  }

  const isOutOfSpan = (date: string): boolean => {
    if (!draftStart) return false
    const low = draftStart <= date ? draftStart : date
    const high = draftStart <= date ? date : draftStart
    return rangeDayCount(low, high) > MAX_REQUEST_DAYS
  }

  const label = formatDateRangeLabel(startDate, endDate)
  const previewDays = rangeDayCount(previewStart, previewEnd)

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger
        aria-label={`Pilih rentang tanggal: ${label}`}
        className="group inline-flex h-9 cursor-pointer items-center gap-2 rounded-none border-2 border-border bg-card px-3 font-mono text-xs font-bold whitespace-nowrap shadow-brutal-sm transition-[box-shadow,background-color] outline-none select-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-11 aria-expanded:bg-muted aria-expanded:shadow-none"
        disabled={disabled}
      >
        <CalendarDays
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="tabular-nums">{label}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-aria-expanded:rotate-180 group-aria-expanded:text-foreground"
        />
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          align="end"
          className="isolate z-50"
          side="bottom"
          sideOffset={6}
        >
          <PopoverPrimitive.Popup className="w-[min(320px,calc(100vw-2rem))] rounded-none border-2 border-border bg-card text-card-foreground shadow-brutal-lg outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            {/* Month Header */}
            <div className="flex items-center justify-between gap-2 border-b-2 border-border bg-muted px-3 py-2.5">
              <Button
                aria-label="Bulan sebelumnya"
                size="icon-xs"
                variant="outline"
                onClick={() => stepMonth(-1)}
              >
                <ChevronLeft aria-hidden="true" className="size-3.5" />
              </Button>
              <span className="font-mono text-xs font-bold tracking-wide uppercase">
                {formatMonthHeading(viewYear, viewMonth)}
              </span>
              <Button
                aria-label="Bulan berikutnya"
                disabled={!canGoNext}
                size="icon-xs"
                variant="outline"
                onClick={() => stepMonth(1)}
              >
                <ChevronRight aria-hidden="true" className="size-3.5" />
              </Button>
            </div>

            {/* Weekday Header + Grid */}
            <div className="p-3" onMouseLeave={() => setHovered(null)}>
              <div
                aria-hidden="true"
                className="mb-1.5 grid grid-cols-7 gap-0.5 text-center font-mono text-[10px] font-bold text-muted-foreground"
              >
                {WEEKDAYS.map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-y-0.5" role="grid">
                {cells.map((date, idx) => {
                  if (!date) {
                    return <span aria-hidden="true" className="h-9" key={`b-${idx}`} />
                  }
                  const isFuture = date > today
                  const isBlockedSpan = isOutOfSpan(date)
                  const dayDisabled = isFuture || isBlockedSpan
                  const isStart = date === previewStart
                  const isEnd = date === previewEnd
                  const isEdge = isStart || isEnd
                  const isInRange = date > previewStart && date < previewEnd
                  const isToday = date === today
                  const dayNum = Number(date.slice(-2))

                  return (
                    <button
                      aria-label={formatDateShort(date, true)}
                      aria-pressed={isEdge}
                      className={cn(
                        "relative flex h-9 cursor-pointer items-center justify-center rounded-none font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        dayDisabled &&
                          "cursor-not-allowed text-muted-foreground opacity-30",
                        !dayDisabled &&
                          !isEdge &&
                          !isInRange &&
                          "text-foreground hover:bg-muted",
                        isInRange &&
                          "bg-primary/20 text-foreground hover:bg-primary/35",
                        isEdge &&
                          "z-10 border-2 border-border bg-primary font-bold text-primary-foreground",
                        isToday &&
                          !isEdge &&
                          "underline decoration-2 underline-offset-4"
                      )}
                      disabled={dayDisabled}
                      key={date}
                      onClick={() => handleDayClick(date)}
                      onFocus={() => {
                        if (draftStart && !dayDisabled) setHovered(date)
                      }}
                      onMouseEnter={() => {
                        if (draftStart && !dayDisabled) setHovered(date)
                      }}
                      type="button"
                    >
                      {dayNum}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-border bg-muted px-3 py-2">
              <div className="min-w-0 font-mono text-[10px] text-muted-foreground">
                {draftStart ? (
                  <span>
                    Pilih akhir (maks. {MAX_REQUEST_DAYS} hari)
                  </span>
                ) : (
                  <span className="tabular-nums">
                    {previewDays} hari terpilih
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {draftStart ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setDraftStart(null)
                      setHovered(null)
                    }}
                  >
                    Batal
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setDraftStart(null)
                    setHovered(null)
                    setOpen(false)
                    onChange({ startDate: today, endDate: today })
                  }}
                >
                  Hari ini
                </Button>
              </div>
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
