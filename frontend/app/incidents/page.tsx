"use client"

import { Download, Pencil, Plus, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/layout/auth-guard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import {
  IncidentForm,
} from "@/components/features/incidents/incident-form"
import { toLocalInput } from "@/lib/datetime"
import { Input } from "@/components/ui/input"
import { LoadingState } from "@/components/ui/spinner"
import { useSession } from "@/hooks/use-session"
import {
  browserTimeZone,
  downloadIncidentPdf,
  fetchAvailability,
  fetchDevices,
  fetchIncidents,
  updateIncident,
  type Device,
  type Incident,
} from "@/lib/api"
import {
  detectIncidents,
  groupIncidents,
  type DetectedIncident,
} from "@/lib/incidents"

function todayLocalInput() {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}

// ISO timestamp for local midnight `days` after the given YYYY-MM-DD date.
function localDayBoundary(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(year, month - 1, day + days, 0, 0, 0, 0).toISOString()
}

// The availability API clips spans to the requested range, so an outage that
// began before the selected start would read as starting at its midnight. Ask
// for extra days before the range so the real start survives; the backend caps
// a request at 32 days, so the lookback shrinks as the selected range grows.
const LOOKBACK_DAYS = 14
const MAX_REQUEST_DAYS = 31

function lookbackDays(startDate: string, endDate: string): number {
  const span =
    Math.round(
      (new Date(localDayBoundary(endDate, 1)).getTime() -
        new Date(localDayBoundary(startDate, 0)).getTime()) /
        86_400_000
    )
  return Math.max(0, Math.min(LOOKBACK_DAYS, MAX_REQUEST_DAYS - span))
}

function formatWindow(value: string): string {
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function formatDuration(seconds: number): string {
  const totalMinutes = Math.max(0, Math.round(seconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0 ? `${hours}j ${minutes}m` : `${minutes}m`
}

type PreFillState = { targetId: string; startedAt: string; endedAt: string }

function IncidentsContent() {
  const [startDate, setStartDate] = useState(todayLocalInput)
  const [endDate, setEndDate] = useState(todayLocalInput)
  const [rows, setRows] = useState<DetectedIncident[]>([])
  const [incidentById, setIncidentById] = useState<Map<string, Incident>>(
    () => new Map()
  )
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)
  const [recordPreFill, setRecordPreFill] = useState<PreFillState | null>(null)
  const [editing, setEditing] = useState<Incident | null>(null)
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
      const [avail, inc, dev] = await Promise.allSettled([
        fetchAvailability({ ...wide, tz: browserTimeZone() }),
        fetchIncidents(wide),
        fetchDevices(),
      ])
      if (dev.status === "fulfilled") setDevices(dev.value)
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
    setCreating(true)
  }

  const closeForm = () => {
    setCreating(false)
    setRecordPreFill(null)
    setEditing(null)
  }

  const formOpen = creating || editing !== null
  const groups = groupIncidents(rows)

  if (session && !editable) {
    return (
      <PageLayout>
        <div className="border-2 border-border bg-card shadow-brutal p-8 text-center text-sm text-muted-foreground">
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
            <Input
              aria-label="Tanggal awal"
              className="w-[150px]"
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
              className="w-[150px]"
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
              <RefreshCw className="size-4" />
              Muat ulang
            </Button>
          </>
        }
        description="Gangguan terdeteksi otomatis dari polling; catat RFO untuk menambahkan penyebab."
        title="Insiden"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {formOpen ? (
        <Dialog open onOpenChange={(next) => !next && closeForm()}>
          <DialogContent className="max-h-[90vh] sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-lg tracking-tight">
                {editing ? "Ubah RFO" : "Catat RFO"}
              </DialogTitle>
              <DialogDescription>
                Lengkapi penyebab gangguan untuk rentang terdeteksi.
              </DialogDescription>
            </DialogHeader>
            <div className="-mx-1 max-h-[64vh] overflow-y-auto px-1">
              <IncidentForm
                devices={devices}
                incident={editing ?? undefined}
                targetId={editing ? undefined : recordPreFill?.targetId}
                preFill={
                  editing || !recordPreFill
                    ? undefined
                    : {
                        startedAt: recordPreFill.startedAt,
                        endedAt: recordPreFill.endedAt,
                      }
                }
                onCancel={closeForm}
                onSaved={() => {
                  closeForm()
                  void load()
                }}
              />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      {loading ? (
        <LoadingState label="Memuat insiden…" />
      ) : rows.length === 0 ? (
        <div className="border-2 border-border bg-card shadow-brutal p-8 text-center">
          <p className="font-medium">Tidak ada gangguan terdeteksi</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Tidak ada gangguan terdeteksi pada rentang ini.
          </p>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-6xl">
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((group) => {
              const stored = group.incidentId
                ? incidentById.get(group.incidentId)
                : undefined
              return (
                <li
                  className="flex flex-col border-2 border-border bg-card shadow-brutal p-5"
                  key={group.targetId}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{group.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {formatWindow(group.startedAt)} –{" "}
                        {group.endedAt
                          ? formatWindow(group.endedAt)
                          : "berlangsung"}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge variant={group.ongoing ? "warning" : "success"}>
                        {group.ongoing ? "Berlangsung" : "Pulih"}
                      </Badge>
                      {group.count > 1 ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {group.count}× · {formatDuration(group.downSeconds)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <p className="mt-3 flex-1 text-sm break-words text-muted-foreground">
                    {group.rfo || "Belum ada RFO."}
                  </p>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {group.incidentId == null ? (
                      editable ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => startRecord(group)}
                        >
                          <Plus className="size-4" />
                          Catat RFO
                        </Button>
                      ) : null
                    ) : (
                      <>
                        {editable && stored && !stored.ended_at ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void closeNow(stored)}
                          >
                            Tandai pulih
                          </Button>
                        ) : null}
                        {editable && stored ? (
                          <Button
                            aria-label="Ubah RFO"
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditing(stored)}
                          >
                            <Pencil className="size-4" />
                            Ubah
                          </Button>
                        ) : null}
                        <Button
                          aria-label="Unduh laporan PDF"
                          disabled={downloadingId === group.incidentId}
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (group.incidentId)
                              void download(group.incidentId)
                          }}
                        >
                          <Download className="size-4" />
                          PDF
                        </Button>
                      </>
                    )}
                  </div>

                  {group.count > 1 ? (
                    <details className="mt-3 border-t border-border pt-2">
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        Rincian {group.count} gangguan
                      </summary>
                      <ul className="mt-2 space-y-1 font-mono text-[11px] text-muted-foreground">
                        {group.spans.map((row) => (
                          <li key={row.key}>
                            {formatWindow(row.startedAt)} –{" "}
                            {row.endedAt
                              ? formatWindow(row.endedAt)
                              : "berlangsung"}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </PageLayout>
  )
}

export default function IncidentsPage() {
  return (
    <AuthGuard>
      <IncidentsContent />
    </AuthGuard>
  )
}
