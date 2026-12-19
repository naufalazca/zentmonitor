"use client"

import {
  Activity,
  CircleAlert,
  Clock3,
  Database,
  FileClock,
  RefreshCw,
  Server,
  ShieldCheck,
  TableProperties,
  TrendingDown,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { PageHeader } from "@/components/base/page-layout"
import {
  IncidentForm,
  toLocalInput,
} from "@/components/incidents/incident-form"
import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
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
import { useSession } from "@/hooks/use-session"
import {
  browserTimeZone,
  fetchAvailability,
  fetchCorporates,
  fetchTargets,
  type AvailabilityReport,
  type AvailabilitySegment,
  type TargetAvailability,
} from "@/lib/api"
import { AvailabilityCalendar, SegmentRow } from "./availability-calendar"
import {
  formatDate,
  formatDuration,
  monthOptions,
  monthRange,
} from "./availability-utils"

type Prefill = {
  targetId: string
  startedAt: string
  endedAt: string
}

function statusLabel(status: TargetAvailability["current_status"]) {
  if (status === "up") return "Operasional"
  if (status === "down") return "Gangguan"
  return "Tanpa data"
}

function FilterField({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: React.ReactNode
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

function Hero({ row }: { row: TargetAvailability }) {
  const noData = row.observed_seconds === 0 || row.uptime_pct === null
  const metrics = [
    {
      label: "Durasi down",
      value: formatDuration(row.down_seconds),
      hint: "Total dalam periode laporan",
      icon: TrendingDown,
      tone: "bg-tone-coral text-tone-ink",
    },
    {
      label: "Durasi up",
      value: formatDuration(row.up_seconds),
      hint: `${formatDuration(row.observed_seconds)} observasi`,
      icon: Clock3,
      tone: "bg-card text-foreground",
    },
    {
      label: "Kejadian down",
      value: String(row.segments.length),
      hint: "Rentang down terdeteksi otomatis",
      icon: CircleAlert,
      tone: "bg-muted text-foreground",
    },
  ]

  return (
    <section
      aria-labelledby="device-summary-title"
      className="grid overflow-hidden border-2 border-border bg-card shadow-brutal-lg lg:grid-cols-[minmax(0,7fr)_minmax(280px,5fr)]"
    >
      <div className="min-w-0 p-5 sm:p-7 lg:p-8">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 border-2 border-border bg-tone-yellow px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-tone-ink uppercase shadow-brutal-sm">
            <Activity aria-hidden="true" className="size-3.5" />
            Ringkasan device
          </span>
          <Badge
            className={
              row.current_status === "up"
                ? "border-success text-foreground"
                : row.current_status === "down"
                  ? "border-destructive text-foreground"
                  : ""
            }
            variant={row.current_status === "unknown" ? "muted" : "outline"}
          >
            {statusLabel(row.current_status)}
          </Badge>
        </div>
        <h2
          className="mt-6 font-heading text-2xl tracking-tight break-words uppercase sm:text-3xl"
          id="device-summary-title"
        >
          {row.name}
        </h2>
        <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
          {row.host || "Host belum diatur"} · {row.kind}
        </p>

        <div className="mt-8 flex min-h-24 items-end gap-3 sm:min-h-32">
          {noData ? (
            <div>
              <p className="font-sans text-7xl leading-none font-semibold tracking-tighter sm:text-8xl">
                —
              </p>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">
                Belum ada sampel polling yang cukup untuk menghitung uptime.
              </p>
            </div>
          ) : (
            <p className="font-sans text-[clamp(4.5rem,10vw,8rem)] leading-[0.8] font-semibold tracking-[-0.065em]">
              {row.uptime_pct?.toFixed(2)}
              <span className="ml-1 text-[0.35em] tracking-normal">%</span>
            </p>
          )}
        </div>
        <p className="mt-5 font-mono text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
          Uptime periode ini
        </p>

        <div className="mt-7 max-w-xl">
          <div className="flex items-baseline justify-between gap-3 font-mono text-xs">
            <span className="text-muted-foreground">Cakupan sampel</span>
            <span className="font-bold tabular-nums">
              {row.coverage_pct.toFixed(1)}%
            </span>
          </div>
          <div
            aria-label="Cakupan sampel"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={row.coverage_pct}
            className="mt-2 h-2.5 overflow-hidden border border-border bg-muted"
            role="meter"
          >
            <div
              className="h-full bg-primary"
              style={{
                width: `${Math.max(0, Math.min(100, row.coverage_pct))}%`,
              }}
            />
          </div>
        </div>
      </div>

      <dl className="grid border-t-2 border-border sm:grid-cols-3 lg:grid-cols-1 lg:border-t-0 lg:border-l-2">
        {metrics.map(({ label, value, hint, icon: Icon, tone }, index) => (
          <div
            className={`flex min-w-0 flex-col justify-center p-5 sm:p-6 ${index > 0 ? "border-t-2 border-border sm:border-t-0 sm:border-l-2 lg:border-t-2 lg:border-l-0" : ""} ${tone}`}
            key={label}
          >
            <dt className="flex items-center justify-between gap-3 font-mono text-[11px] font-bold tracking-wider uppercase">
              {label}
              <Icon aria-hidden="true" className="size-4 shrink-0" />
            </dt>
            <dd className="mt-3 font-sans text-2xl leading-tight font-semibold break-words sm:text-3xl">
              {value}
            </dd>
            <dd className="mt-1.5 font-mono text-[11px] opacity-80">{hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function IncidentJournal({
  row,
  report,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  report: AvailabilityReport
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  const start = new Date(report.from)
  const end = new Date(report.to)
  const down = row.segments.filter((segment) => segment.status === "down")
  return (
    <section
      aria-labelledby="incident-journal-title"
      className="min-w-0 border-2 border-border bg-card shadow-brutal"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border bg-muted px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <FileClock aria-hidden="true" className="size-5" />
          <div>
            <h2
              className="font-heading text-lg tracking-tight uppercase"
              id="incident-journal-title"
            >
              Jurnal gangguan
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              Kronologi dan tindak lanjut RFO
            </p>
          </div>
        </div>
        <Badge
          className={down.length === 0 ? "border-success" : ""}
          variant={down.length ? "destructive" : "outline"}
        >
          {down.length} kejadian
        </Badge>
      </div>
      <div className="p-4 sm:p-5">
        {down.length === 0 ? (
          <div className="border-2 border-dashed border-border px-5 py-10 text-center">
            <ShieldCheck
              aria-hidden="true"
              className="mx-auto size-8 text-success"
            />
            <p className="mt-3 font-semibold">Bulan ini bersih</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Tidak ada gangguan tercatat pada bulan ini.
            </p>
          </div>
        ) : (
          <ol className="space-y-6">
            {down.map((segment, index) => (
              <SegmentRow
                dayEnd={end}
                dayStart={start}
                editable={editable}
                index={index}
                key={`${segment.start}-${segment.end}`}
                onRecord={onRecord}
                segment={segment}
              />
            ))}
          </ol>
        )}
        {down.length > 0 ? (
          <p className="mt-6 border-t-2 border-border/30 pt-3 font-mono text-[11px] text-muted-foreground">
            Durasi dibatasi rentang laporan yang dipilih.
          </p>
        ) : null}
      </div>
    </section>
  )
}

function DailyTable({ row }: { row: TargetAvailability }) {
  return (
    <section
      aria-labelledby="daily-table-title"
      className="min-w-0 border-2 border-border bg-card shadow-brutal"
    >
      <div className="flex items-center justify-between gap-3 border-b-2 border-border bg-muted px-4 py-4">
        <div className="flex items-center gap-3">
          <TableProperties aria-hidden="true" className="size-5" />
          <div>
            <h2
              className="font-heading text-lg tracking-tight uppercase"
              id="daily-table-title"
            >
              Data harian
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              Alternatif tabel kalender
            </p>
          </div>
        </div>
        <Database aria-hidden="true" className="size-4 text-muted-foreground" />
      </div>
      <dl className="grid grid-cols-2 border-b-2 border-border">
        <div className="p-4">
          <dt className="font-mono text-[11px] text-muted-foreground uppercase">
            Cakupan
          </dt>
          <dd className="mt-1 font-mono text-lg font-bold tabular-nums">
            {row.coverage_pct.toFixed(1)}%
          </dd>
        </div>
        <div className="border-l-2 border-border p-4">
          <dt className="font-mono text-[11px] text-muted-foreground uppercase">
            Observasi
          </dt>
          <dd className="mt-1 font-mono text-sm font-bold">
            {formatDuration(row.observed_seconds)}
          </dd>
        </div>
      </dl>
      <div className="max-h-[420px] overflow-x-auto overflow-y-auto">
        <table className="w-full table-fixed text-left text-xs">
          <caption className="sr-only">
            Uptime, durasi down, dan jumlah kejadian per tanggal untuk{" "}
            {row.name}
          </caption>
          <thead className="sticky top-0 z-10 bg-card font-mono text-[10px] tracking-wider text-muted-foreground uppercase shadow-[0_2px_0_var(--border)]">
            <tr>
              <th className="w-[24%] px-3 py-3" scope="col">
                Tanggal
              </th>
              <th className="w-[25%] px-2 py-3 text-right" scope="col">
                Uptime
              </th>
              <th className="w-[34%] px-2 py-3 text-right" scope="col">
                Down
              </th>
              <th className="w-[17%] px-2 py-3 text-right" scope="col">
                Jml
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/25">
            {row.days.map((day) => (
              <tr
                className="transition-colors hover:bg-muted/60"
                key={day.date}
              >
                <th
                  className="px-3 py-3 font-mono font-medium whitespace-nowrap"
                  scope="row"
                >
                  <time dateTime={day.date}>{formatDate(day.date)}</time>
                </th>
                <td className="px-2 py-3 text-right font-mono tabular-nums">
                  {day.uptime_pct === null
                    ? "—"
                    : `${day.uptime_pct.toFixed(2)}%`}
                </td>
                <td className="px-2 py-3 text-right font-mono break-words tabular-nums">
                  {formatDuration(day.down_seconds)}
                </td>
                <td className="px-2 py-3 text-right font-mono tabular-nums">
                  {day.down_events}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function BoardSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6" role="status">
      <div className="h-36 animate-pulse border-2 border-border bg-card shadow-brutal" />
      <div className="grid overflow-hidden border-2 border-border bg-card shadow-brutal-lg lg:grid-cols-[7fr_5fr]">
        <div className="h-80 animate-pulse p-7" />
        <div className="h-48 animate-pulse border-t-2 border-border bg-muted lg:h-auto lg:border-t-0 lg:border-l-2" />
      </div>
      <div className="h-[520px] animate-pulse border-2 border-border bg-card shadow-brutal" />
      <span className="sr-only">Memuat ketersediaan…</span>
    </div>
  )
}

export function Availability() {
  const [report, setReport] = useState<AvailabilityReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [prefill, setPrefill] = useState<Prefill | null>(null)
  const [prefillOpen, setPrefillOpen] = useState(false)
  const [monthOffset, setMonthOffset] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [group, setGroup] = useState("all")
  const [corporateNames, setCorporateNames] = useState<Record<string, string>>(
    {}
  )
  const [targetGroup, setTargetGroup] = useState<Record<string, string>>({})
  const requestId = useRef(0)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"
  const months = useMemo(() => monthOptions(6), [])
  const timezone = useMemo(() => browserTimeZone(), [])

  const load = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    setError("")
    try {
      const next = await fetchAvailability({
        ...monthRange(monthOffset),
        tz: browserTimeZone(),
      })
      if (requestId.current === id) setReport(next)
    } catch (caught) {
      if (requestId.current === id) {
        setError(caught instanceof Error ? caught.message : "Request failed")
      }
    } finally {
      if (requestId.current === id) setLoading(false)
    }
  }, [monthOffset])

  useEffect(() => {
    // Timer keeps synchronous setState out of the effect body; newest request wins.
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [corps, targets] = await Promise.all([
        fetchCorporates().catch(() => []),
        fetchTargets().catch(() => []),
      ])
      if (!alive) return
      setCorporateNames(
        Object.fromEntries(corps.map((item) => [item.id, item.name] as const))
      )
      setTargetGroup(
        Object.fromEntries(
          targets
            .filter((item) => item.corporate_id)
            .map((item) => [item.id, item.corporate_id as string] as const)
        )
      )
    })()
    return () => {
      alive = false
    }
  }, [])

  const devices = report?.devices ?? []
  const filtered = devices.filter((device) => {
    if (group === "all") return true
    const corporateId = targetGroup[device.target_id]
    return group === "none" ? !corporateId : corporateId === group
  })
  const selected =
    filtered.find((device) => device.target_id === selectedId) ??
    filtered[0] ??
    null
  const monthLabel =
    months.find((month) => month.offset === monthOffset)?.label ?? "—"
  const monthItems = Object.fromEntries(
    months.map((month) => [String(month.offset), month.label])
  )
  const groupItems = {
    all: "Semua group",
    none: "Tanpa group",
    ...corporateNames,
  }
  const deviceItems = Object.fromEntries(
    filtered.map((device) => [device.target_id, device.name])
  )

  const record = (segment: AvailabilitySegment) => {
    if (!selected) return
    setPrefill({
      targetId: selected.target_id,
      startedAt: toLocalInput(segment.start),
      endedAt: segment.ongoing ? "" : toLocalInput(segment.end),
    })
    setPrefillOpen(true)
  }

  return (
    <>
      <PageHeader
        description="Rekaman uptime dan gangguan per device dari sampel polling icmp.up."
        title="Ketersediaan"
      />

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
