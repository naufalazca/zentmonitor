"use client"

import { RefreshCw, Search, ShieldCheck, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { IncidentDrawer } from "@/components/features/incidents/incident-drawer"
import { IncidentKpiStrip } from "@/components/features/incidents/incident-kpi-strip"
import { IncidentLedgerRow } from "@/components/features/incidents/incident-ledger-row"
import {
  formatDuration,
  localDayBoundary,
  lookbackDays,
  matchDatePreset,
  offsetLocalDate,
  sofLabel,
  todayLocalInput,
  type DatePreset,
  type IncidentStatusFilter,
} from "@/components/features/incidents/incident-utils"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import { BarStamp, PanelBar } from "@/components/layout/panel"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LoadingState } from "@/components/ui/spinner"
import { useSession } from "@/hooks/use-session"
import {
  browserTimeZone,
  downloadIncidentPdf,
  fetchAvailability,
  fetchDevices,
  fetchIncidents,
  fetchVendors,
  updateIncident,
  type Device,
  type Incident,
  type Vendor,
} from "@/lib/api"
import { toLocalInput } from "@/lib/datetime"
import {
  detectIncidents,
  groupIncidents,
  type DetectedIncident,
} from "@/lib/incidents"
import { cn } from "@/lib/utils"

type PreFillState = { targetId: string; startedAt: string; endedAt: string }

const DATE_PRESETS: { value: Exclude<DatePreset, "custom">; label: string; daysAgo: number }[] = [
  { value: "today", label: "Hari ini", daysAgo: 0 },
  { value: "7d", label: "7 Hari", daysAgo: 6 },
  { value: "30d", label: "30 Hari", daysAgo: 29 },
]

export function IncidentsBoard() {
  const [startDate, setStartDate] = useState(todayLocalInput)
  const [endDate, setEndDate] = useState(todayLocalInput)
  const [rows, setRows] = useState<DetectedIncident[]>([])
  const [incidentById, setIncidentById] = useState<Map<string, Incident>>(
    () => new Map()
  )
  const [devices, setDevices] = useState<Device[]>([])
  const [vendors, setVendors] = useState<Vendor[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [statusFilter, setStatusFilter] = useState<IncidentStatusFilter>("all")
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState(false)
  const [recordPreFill, setRecordPreFill] = useState<PreFillState | null>(null)
  const [editing, setEditing] = useState<Incident | null>(null)
  const [closingId, setClosingId] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const fetching = useRef(false)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"

  const load = useCallback(async () => {
    if (startDate > endDate) {
      setError("Tanggal awal harus sebelum atau sama dengan tanggal akhir.")
      setLoading(false)
      return
    }
    if (fetching.current) return
    fetching.current = true
    setError("")
    const range = {
      from: localDayBoundary(startDate, 0),
      to: localDayBoundary(endDate, 1),
    }
    const wide = {
      from: localDayBoundary(startDate, -lookbackDays(startDate, endDate)),
      to: range.to,
    }
    try {
      const [avail, inc, dev, vend] = await Promise.allSettled([
        fetchAvailability({ ...wide, tz: browserTimeZone() }),
        fetchIncidents(wide),
        fetchDevices(),
        fetchVendors(),
      ])
      if (dev.status === "fulfilled") setDevices(dev.value)
      if (vend.status === "fulfilled") setVendors(vend.value)
      if (avail.status === "fulfilled" && inc.status === "fulfilled") {
        // RFO already joined onto each down span by the backend.
        setRows(detectIncidents(avail.value, range))
        setIncidentById(new Map(inc.value.map((item) => [item.id, item])))
      } else {
        const failed = [avail, inc].find((r) => r.status === "rejected")
        const reason =
          failed && failed.status === "rejected" ? failed.reason : null
        setError(reason instanceof Error ? reason.message : "Request failed")
      }
      if (dev.status === "rejected") {
        setError(
          dev.reason instanceof Error
            ? dev.reason.message
            : "Gagal memuat device"
        )
      }
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [startDate, endDate])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const closeNow = async (incident: Incident) => {
    setClosingId(incident.id)
    setError("")
    try {
      await updateIncident(incident.id, {
        target_id: incident.target_id,
        started_at: incident.started_at,
        ended_at: new Date().toISOString(),
        rfo: incident.rfo,
        sof: incident.sof,
        vendor_id: incident.vendor_id,
      })
      await load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setClosingId(null)
    }
  }

  const download = async (incidentId: string) => {
    setDownloadingId(incidentId)
    setError("")
    try {
      await downloadIncidentPdf(incidentId, {
        from: localDayBoundary(startDate, 0),
        to: localDayBoundary(endDate, 1),
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unduh gagal")
    } finally {
      setDownloadingId(null)
    }
  }

  const startRecord = (span: {
    targetId: string
    startedAt: string
    endedAt: string | null
  }) => {
    setRecordPreFill({
      targetId: span.targetId,
      startedAt: toLocalInput(span.startedAt),
      endedAt: span.endedAt ? toLocalInput(span.endedAt) : "",
    })
    setEditing(null)
    setCreating(true)
  }

  const startEdit = (incident: Incident) => {
    setCreating(false)
    setRecordPreFill(null)
    setEditing(incident)
  }

  const closeForm = () => {
    setCreating(false)
    setRecordPreFill(null)
    setEditing(null)
  }

  const applyPreset = (daysAgo: number) => {
    setLoading(true)
    setStartDate(offsetLocalDate(daysAgo))
    setEndDate(todayLocalInput())
  }

  const groups = useMemo(() => groupIncidents(rows), [rows])
  const vendorById = useMemo(
    () => new Map(vendors.map((vendor) => [vendor.id, vendor.name])),
    [vendors]
  )

  const ongoingCount = useMemo(
    () => groups.filter((group) => group.ongoing).length,
    [groups]
  )
  const pendingRfoCount = useMemo(
    () => groups.filter((group) => group.incidentId === null).length,
    [groups]
  )
  const recoveredCount = useMemo(
    () => groups.filter((group) => !group.ongoing).length,
    [groups]
  )
  const totalDownSeconds = useMemo(
    () => groups.reduce((sum, group) => sum + group.downSeconds, 0),
    [groups]
  )

  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase()
    return groups.filter((group) => {
      if (statusFilter === "ongoing" && !group.ongoing) return false
      if (statusFilter === "no-rfo" && group.incidentId !== null) return false
      if (statusFilter === "recovered" && group.ongoing) return false
      if (!query) return true
      const stored = group.incidentId
        ? incidentById.get(group.incidentId)
        : undefined
      const vendorName = stored?.vendor_id
        ? vendorById.get(stored.vendor_id)
        : undefined
      const sof = sofLabel(stored?.sof, vendorName) ?? ""
      const haystack = `${group.name} ${group.host} ${group.rfo} ${sof}`.toLowerCase()
      return haystack.includes(query)
    })
  }, [groups, incidentById, search, statusFilter, vendorById])

  const filteredDownSeconds = useMemo(
    () => filteredGroups.reduce((sum, group) => sum + group.downSeconds, 0),
    [filteredGroups]
  )

  const activePreset = matchDatePreset(startDate, endDate)
  const formOpen = creating || editing !== null

  const statusTabs: {
    value: IncidentStatusFilter
    label: string
    count: number
  }[] = [
    { value: "all", label: "Semua", count: groups.length },
    { value: "ongoing", label: "Berlangsung", count: ongoingCount },
    { value: "no-rfo", label: "Belum RFO", count: pendingRfoCount },
    { value: "recovered", label: "Pulih", count: recoveredCount },
  ]

  if (session && !editable) {
    return (
      <PageLayout>
        <div className="border-2 border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-brutal">
          Hanya manager dan superadmin yang dapat mengakses insiden.
        </div>
      </PageLayout>
    )
  }

  return (
    <PageLayout>
      <PageHeader
        actions={
          <>
            <div
              aria-label="Preset rentang tanggal"
              className="inline-flex items-center gap-0.5 border-2 border-border bg-card p-0.5 shadow-brutal-sm"
              role="group"
            >
              {DATE_PRESETS.map((preset) => {
                const active = activePreset === preset.value
                return (
                  <button
                    aria-pressed={active}
                    className={cn(
                      "h-7 cursor-pointer rounded-none border-2 border-transparent px-2.5 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      active
                        ? "border-border bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    key={preset.value}
                    onClick={() => applyPreset(preset.daysAgo)}
                    type="button"
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
            <Input
              aria-label="Tanggal awal"
              className="h-9 w-[144px]"
              max={endDate}
              type="date"
              value={startDate}
              onChange={(event) => {
                setLoading(true)
                setStartDate(event.target.value)
              }}
            />
            <Input
              aria-label="Tanggal akhir"
              className="h-9 w-[144px]"
              min={startDate}
              max={todayLocalInput()}
              type="date"
              value={endDate}
              onChange={(event) => {
                setLoading(true)
                setEndDate(event.target.value)
              }}
            />
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw
                aria-hidden="true"
                className={cn("size-4", loading && "animate-spin")}
              />
              Muat ulang
            </Button>
          </>
        }
        description="Gangguan terdeteksi otomatis dari polling; catat RFO untuk menambahkan penyebab."
        title="Insiden"
      />

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <IncidentKpiStrip
        activeFilter={statusFilter}
        deviceCount={groups.length}
        ongoingCount={ongoingCount}
        pendingRfoCount={pendingRfoCount}
        totalDownSeconds={totalDownSeconds}
        totalEvents={rows.length}
        onSelectFilter={setStatusFilter}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          aria-label="Filter status insiden"
          className="inline-flex flex-wrap items-center gap-1 border-2 border-border bg-card p-1 shadow-brutal-sm"
          role="tablist"
        >
          {statusTabs.map((tab) => {
            const active = statusFilter === tab.value
            return (
              <button
                aria-selected={active}
                className={cn(
                  "flex h-7 cursor-pointer items-center gap-1.5 rounded-none border-2 border-transparent px-3 font-mono text-xs font-bold uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active
                    ? "border-border bg-primary text-primary-foreground shadow-brutal-sm"
                    : "text-muted-foreground hover:border-border hover:text-foreground"
                )}
                key={tab.value}
                onClick={() => setStatusFilter(tab.value)}
                role="tab"
                type="button"
              >
                {tab.label}
                <span
                  className={cn(
                    "font-mono text-[11px] tabular-nums",
                    active ? "text-primary-foreground/80" : "text-muted-foreground"
                  )}
                >
                  {tab.count}
                </span>
              </button>
            )
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Cari insiden"
            className="h-9 pr-8 pl-9"
            placeholder="Cari device, IP, atau RFO…"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search ? (
            <button
              aria-label="Hapus pencarian"
              className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => setSearch("")}
              type="button"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <LoadingState label="Memuat insiden…" />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center border-2 border-dashed border-border bg-card px-6 py-12 text-center">
          <ShieldCheck aria-hidden="true" className="size-7 text-success" />
          <p className="mt-3 font-medium">Tidak ada gangguan terdeteksi</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Tidak ada gangguan terdeteksi pada rentang ini.
          </p>
          {startDate === endDate ? (
            <Button
              className="mt-4"
              size="sm"
              variant="outline"
              onClick={() => applyPreset(6)}
            >
              Lihat 7 hari terakhir
            </Button>
          ) : null}
        </div>
      ) : (
        <section
          aria-busy={loading}
          className={cn(
            "overflow-hidden border-2 border-border bg-card shadow-brutal transition-opacity duration-150",
            loading && "opacity-60"
          )}
        >
          <PanelBar
            actions={
              <BarStamp>
                {filteredGroups.length} perangkat ·{" "}
                {formatDuration(filteredDownSeconds)}
              </BarStamp>
            }
            index="01"
            meta={
              startDate === endDate
                ? startDate
                : `${startDate} s.d. ${endDate}`
            }
            title="Daftar gangguan"
          />
          {filteredGroups.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <p className="font-mono text-xs text-muted-foreground">
                Tidak ada insiden yang cocok dengan filter ini.
              </p>
              <Button
                className="mt-3"
                size="sm"
                variant="outline"
                onClick={() => {
                  setStatusFilter("all")
                  setSearch("")
                }}
              >
                Reset filter
              </Button>
            </div>
          ) : (
            <ul className="divide-y-2 divide-border/40">
              {filteredGroups.map((group) => {
                const stored = group.incidentId
                  ? incidentById.get(group.incidentId)
                  : undefined
                const vendorName = stored?.vendor_id
                  ? vendorById.get(stored.vendor_id)
                  : undefined
                return (
                  <IncidentLedgerRow
                    closingId={closingId}
                    downloadingId={downloadingId}
                    editable={editable}
                    group={group}
                    incidentById={incidentById}
                    key={group.targetId}
                    stored={stored}
                    vendorName={vendorName}
                    onCloseNow={(incident) => void closeNow(incident)}
                    onDownload={(incidentId) => void download(incidentId)}
                    onEdit={startEdit}
                    onRecord={startRecord}
                  />
                )
              })}
            </ul>
          )}
        </section>
      )}

      <IncidentDrawer
        devices={devices}
        incident={editing}
        open={formOpen}
        preFill={recordPreFill}
        vendors={vendors}
        onOpenChange={(next) => {
          if (!next) closeForm()
        }}
        onSaved={() => {
          closeForm()
          void load()
        }}
      />
    </PageLayout>
  )
}
