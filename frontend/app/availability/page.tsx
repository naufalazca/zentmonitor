"use client"

import { CircleCheck, CircleX, RefreshCw, TriangleAlert } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/base/auth-guard"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  fetchAvailability,
  fetchDevices,
  type DailyAvailability,
  type Device,
} from "@/lib/api"

type Tone = "up" | "warn" | "down"

function toneOf(pct: number): Tone {
  if (pct >= 99.5) return "up"
  if (pct >= 95) return "warn"
  return "down"
}

const toneText: Record<Tone, string> = {
  up: "text-success",
  warn: "text-warning",
  down: "text-destructive",
}

const toneBar: Record<Tone, string> = {
  up: "bg-success",
  warn: "bg-warning",
  down: "bg-destructive",
}

const toneDot: Record<Tone, string> = {
  up: "bg-success shadow-[0_0_8px_var(--success)]",
  warn: "bg-warning shadow-[0_0_8px_var(--warning)]",
  down: "bg-destructive shadow-[0_0_8px_var(--destructive)]",
}

function statusLabel(tone: Tone) {
  if (tone === "up") return "Operasional"
  if (tone === "warn") return "Terganggu sebagian"
  return "Gangguan"
}

// countryFlag turns an ISO 3166-1 alpha-2 code into its regional-indicator
// emoji flag (ID -> 🇮🇩). No asset, no dependency; unknown/invalid codes yield "".
function countryFlag(code: string) {
  const cc = code.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(cc)) return ""
  return String.fromCodePoint(
    ...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)
  )
}

function todayLocalInput() {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}

function formatDate(value: string) {
  if (!value) return "Hari ini"
  return new Date(`${value}T00:00:00`).toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

type Merged = {
  targetId: string
  name: string
  host: string
  kind: string
  samples: number
  pct: number
  asn: string
  asName: string
  asDomain: string
  countryCode: string
  country: string
}

function HeartbeatBar({ pct }: { pct: number }) {
  const tone = toneOf(pct)
  const width = Math.max(0, Math.min(100, pct))
  return (
    <div
      aria-hidden="true"
      className="relative h-3 w-full overflow-hidden rounded-full bg-destructive/25"
      title={`${pct.toFixed(2)}% tersedia`}
    >
      <div
        className={`absolute inset-y-0 left-0 rounded-full ${toneBar[tone]}`}
        style={{ width: `${width}%` }}
      />
      {/* Tick texture gives the segmented uptime-bar look without implying an
          order we do not have (we only know the ratio, not the timeline). */}
      <div
        className="absolute inset-0 opacity-30"
        style={{
          backgroundImage:
            "repeating-linear-gradient(90deg, transparent 0 5px, var(--background) 5px 6px)",
        }}
      />
    </div>
  )
}

function AvailabilityContent() {
  const [date, setDate] = useState(todayLocalInput)
  const [rows, setRows] = useState<DailyAvailability[]>([])
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const fetching = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      const [availability, list] = await Promise.all([
        fetchAvailability(date || todayLocalInput()),
        fetchDevices(),
      ])
      setRows(availability)
      setDevices(list)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [date])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const table = useMemo<Merged[]>(() => {
    const deviceById = new Map(devices.map((device) => [device.id, device]))
    // Merge by target so a single-day view always shows one row per device,
    // even if the backend returns more than one day bucket (samples-weight the
    // ratio so the merged pct stays correct).
    const acc = new Map<string, Merged>()
    for (const row of rows) {
      const device = deviceById.get(row.target_id)
      const prev = acc.get(row.target_id)
      const samples = (prev?.samples ?? 0) + row.samples
      const weighted =
        samples > 0
          ? ((prev?.pct ?? 0) * (prev?.samples ?? 0) +
              row.up_ratio * 100 * row.samples) /
            samples
          : 0
      acc.set(row.target_id, {
        targetId: row.target_id,
        name: device?.name ?? row.target_id,
        host: String(device?.config?.host ?? ""),
        kind: device?.kind ?? "",
        samples,
        pct: weighted,
        asn: device?.ip_asn ?? "",
        asName: device?.as_name ?? "",
        asDomain: device?.as_domain ?? "",
        countryCode: device?.country_code ?? "",
        country: device?.country ?? "",
      })
    }
    return [...acc.values()].sort((a, b) => {
      if (a.pct !== b.pct) return a.pct - b.pct
      return a.name.localeCompare(b.name)
    })
  }, [rows, devices])

  const summary = useMemo(() => {
    if (table.length === 0) return { avg: 0, down: 0, total: 0 }
    const avg =
      table.reduce((sum, row) => sum + row.pct, 0) / table.length
    const down = table.filter((row) => toneOf(row.pct) !== "up").length
    return { avg, down, total: table.length }
  }, [table])

  const overallTone = table.length === 0 ? "warn" : toneOf(summary.avg)

  return (
    <PageLayout>
      <PageHeader
        actions={
          <>
            <Input
              aria-label="Tanggal"
              className="w-[180px]"
              max={todayLocalInput()}
              type="date"
              value={date}
              onChange={(event) => {
                setLoading(true)
                setDate(event.target.value)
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
        description={`Ketersediaan harian per device, dihitung dari sampel icmp.up (UTC) · ${formatDate(date)}.`}
        title="Ketersediaan"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {loading ? (
        <div className="rounded-xl bg-card border border-border p-6 text-center text-sm text-muted-foreground">
          Memuat ketersediaan…
        </div>
      ) : table.length === 0 ? (
        <div className="rounded-xl bg-card border border-border p-8 text-center">
          <p className="font-medium">Belum ada data ketersediaan</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Tidak ada sampel icmp.up pada tanggal ini.
          </p>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-3xl space-y-6">
          <section
            aria-live="polite"
            className="flex items-center gap-4 rounded-xl bg-card border border-border px-6 py-5"
          >
            <span
              className={`size-3 shrink-0 rounded-full ${toneDot[overallTone]}`}
            />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {summary.down === 0 ? "Semua sistem operasional" : `${summary.down} device terganggu`}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {summary.total} device dipantau · rata-rata{" "}
                {summary.avg.toFixed(2)}%
              </p>
            </div>
            {overallTone === "up" ? (
              <CircleCheck aria-hidden="true" className="size-6 text-success" />
            ) : overallTone === "warn" ? (
              <TriangleAlert aria-hidden="true" className="size-6 text-warning" />
            ) : (
              <CircleX aria-hidden="true" className="size-6 text-destructive" />
            )}
          </section>

          <ul className="space-y-3">
            {table.map((row) => {
              const tone = toneOf(row.pct)
              return (
                <li
                  className="rounded-xl bg-card border border-border px-5 py-4 transition-colors hover:border-primary/40"
                  key={row.targetId}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`size-2.5 shrink-0 rounded-full ${toneDot[tone]}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{row.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {row.host || "—"}
                        {row.kind ? ` · ${row.kind}` : ""}
                      </p>
                      {(row.asn || row.country) && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {[row.asn, countryFlag(row.countryCode)]
                            .filter(Boolean)
                            .join(" · ")}
                          {row.asName ? (
                            <span className="text-muted-foreground/70">
                              {row.asn || row.countryCode ? " — " : ""}
                              {row.asName}
                            </span>
                          ) : null}
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      <p
                        className={`font-mono text-lg font-semibold tabular-nums ${toneText[tone]}`}
                      >
                        {row.pct.toFixed(2)}%
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {statusLabel(tone)}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <HeartbeatBar pct={row.pct} />
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {row.samples}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </PageLayout>
  )
}

export default function AvailabilityPage() {
  return (
    <AuthGuard>
      <AvailabilityContent />
    </AuthGuard>
  )
}
