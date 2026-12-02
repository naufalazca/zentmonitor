"use client"

import { Download, Pencil, Plus, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/base/auth-guard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { IncidentForm } from "@/components/incidents/incident-form"
import { Input } from "@/components/ui/input"
import { useSession } from "@/hooks/use-session"
import {
  downloadIncidentPdf,
  fetchDevices,
  fetchIncidents,
  updateIncident,
  type Device,
  type Incident,
} from "@/lib/api"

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

function formatWindow(value: string): string {
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function IncidentsContent() {
  const [startDate, setStartDate] = useState(todayLocalInput)
  const [endDate, setEndDate] = useState(todayLocalInput)
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Incident | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const fetching = useRef(false)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"

  const deviceName = new Map(devices.map((device) => [device.id, device.name]))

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
    try {
      const [inc, dev] = await Promise.allSettled([
        fetchIncidents(range),
        fetchDevices(),
      ])
      if (inc.status === "fulfilled") {
        setIncidents(inc.value)
      } else {
        setError(
          inc.reason instanceof Error ? inc.reason.message : "Request failed"
        )
      }
      if (dev.status === "fulfilled") {
        setDevices(dev.value)
      } else if (inc.status === "fulfilled") {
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
      const saved = await updateIncident(incident.id, {
        target_id: incident.target_id,
        started_at: incident.started_at,
        ended_at: new Date().toISOString(),
        rfo: incident.rfo,
      })
      setIncidents((current) =>
        current.map((item) => (item.id === saved.id ? saved : item))
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    }
  }

  const download = async (incident: Incident) => {
    setDownloadingId(incident.id)
    setError("")
    try {
      await downloadIncidentPdf(incident.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unduh gagal")
    } finally {
      setDownloadingId(null)
    }
  }

  const formOpen = creating || editing !== null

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
            {editable && !formOpen ? (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" />
                Tambah insiden
              </Button>
            ) : null}
          </>
        }
        description="Catatan penyebab gangguan (RFO) per device pada rentang terpilih."
        title="Insiden"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {formOpen ? (
        <div className="mx-auto w-full max-w-2xl">
          <IncidentForm
            devices={devices}
            incident={editing ?? undefined}
            onCancel={() => {
              setCreating(false)
              setEditing(null)
            }}
            onSaved={(saved) => {
              setCreating(false)
              setEditing(null)
              setIncidents((current) => {
                const next = current.filter((item) => item.id !== saved.id)
                next.push(saved)
                return next
              })
            }}
          />
        </div>
      ) : null}

      {loading ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          Memuat insiden…
        </div>
      ) : incidents.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <p className="font-medium">Belum ada insiden</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Tidak ada RFO pada rentang ini.
          </p>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-6xl">
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {incidents.map((incident) => (
              <li
                className="flex flex-col rounded-xl border border-border bg-card p-5"
                key={incident.id}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {deviceName.get(incident.target_id) ?? incident.target_id}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {formatWindow(incident.started_at)} –{" "}
                      {incident.ended_at
                        ? formatWindow(incident.ended_at)
                        : "berlangsung"}
                    </p>
                  </div>
                  <Badge variant={incident.ended_at ? "success" : "warning"}>
                    {incident.ended_at ? "Pulih" : "Berlangsung"}
                  </Badge>
                </div>

                <p className="mt-3 flex-1 text-sm break-words">{incident.rfo}</p>

                <div className="mt-4 flex flex-wrap gap-2">
                  {editable && !incident.ended_at ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void closeNow(incident)}
                    >
                      Tandai pulih
                    </Button>
                  ) : null}
                  {editable ? (
                    <Button
                      aria-label="Ubah RFO"
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditing(incident)}
                    >
                      <Pencil className="size-4" />
                      Ubah
                    </Button>
                  ) : null}
                  <Button
                    aria-label="Unduh laporan PDF"
                    disabled={downloadingId === incident.id}
                    size="sm"
                    variant="ghost"
                    onClick={() => void download(incident)}
                  >
                    <Download className="size-4" />
                    PDF
                  </Button>
                </div>
              </li>
            ))}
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
