"use client"

import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  TriangleAlert,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/base/auth-guard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useSession } from "@/hooks/use-session"
import {
  fetchProblems,
  type Problem,
  type ProblemPage,
  type ProblemSeverity,
  type ProblemSource,
  type ProblemStatusFilter,
} from "@/lib/api"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 25

const sourceTabs: { value: ProblemSource | ""; label: string }[] = [
  { value: "", label: "Semua" },
  { value: "poller", label: "Poller" },
  { value: "app", label: "Aplikasi" },
]

// kindLabel maps the stable backend kind codes to operator-facing Indonesian.
const kindLabel: Record<string, string> = {
  poll_failed: "Polling gagal",
  icmp_failed: "ICMP gagal",
  enrich_failed: "Pengumpulan data gagal",
  unreachable: "Host tidak merespons",
  store_failed: "Gagal menyimpan metrik",
  no_collector: "Collector tidak dikenali",
  http_5xx: "Server error (5xx)",
  panic: "Panic",
}

const severityMeta: Record<
  ProblemSeverity,
  { label: string; variant: "warning" | "destructive" | "default" }
> = {
  warning: { label: "Peringatan", variant: "warning" },
  error: { label: "Error", variant: "destructive" },
  critical: { label: "Kritis", variant: "destructive" },
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function ProblemRow({ problem }: { problem: Problem }) {
  const [open, setOpen] = useState(false)
  const severity = severityMeta[problem.severity] ?? severityMeta.error
  const resolved = problem.resolved_at !== null

  return (
    <>
      <tr className="border-t border-border align-top transition-colors hover:bg-muted/40">
        <td className="whitespace-nowrap px-6 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
          {formatTime(problem.last_seen)}
        </td>
        <td className="px-6 py-3.5">
          <Badge variant="outline">
            {problem.source === "poller" ? "Poller" : "Aplikasi"}
          </Badge>
        </td>
        <td className="px-6 py-3.5">
          <Badge variant={severity.variant}>
            {severity.label}
          </Badge>
        </td>
        <td className="px-6 py-3.5">
          <button
            aria-expanded={open}
            className="flex w-full items-start gap-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            onClick={() => setOpen((value) => !value)}
            type="button"
          >
            {open ? (
              <ChevronDown aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0">
              <span className="block font-medium">
                {kindLabel[problem.kind] ?? problem.kind}
              </span>
              <span className="mt-0.5 block max-w-[52ch] truncate text-sm text-muted-foreground">
                {problem.message}
              </span>
            </span>
          </button>
        </td>
        <td className="max-w-[18ch] truncate px-6 py-3.5 text-sm">
          {problem.target_name ?? "—"}
        </td>
        <td className="whitespace-nowrap px-6 py-3.5 font-mono text-xs tabular-nums">
          {problem.occurrences}×
        </td>
        <td className="px-6 py-3.5">
          <Badge variant={resolved ? "success" : "warning"}>
            {resolved ? "Pulih" : "Terbuka"}
          </Badge>
        </td>
      </tr>
      {open && (
        <tr className="border-t border-border bg-muted/30">
          <td colSpan={7} className="px-6 py-4">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
                  Pertama terlihat
                </dt>
                <dd className="mt-1 font-mono text-xs tabular-nums">
                  {formatTime(problem.first_seen)}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
                  Pulih
                </dt>
                <dd className="mt-1 font-mono text-xs tabular-nums">
                  {problem.resolved_at ? formatTime(problem.resolved_at) : "Belum pulih"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
                  Detail
                </dt>
                <dd className="mt-1">
                  <pre className="max-h-64 overflow-auto rounded-md border border-border bg-card p-3 font-mono text-xs break-words whitespace-pre-wrap">
                    {problem.detail || problem.message}
                  </pre>
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
                  Fingerprint
                </dt>
                <dd className="mt-1 font-mono text-xs break-all text-muted-foreground">
                  {problem.fingerprint}
                </dd>
              </div>
            </dl>
          </td>
        </tr>
      )}
    </>
  )
}

function ProblemsContent() {
  const session = useSession()
  const canView =
    session?.role === "superadmin" || session?.role === "manager"

  const [source, setSource] = useState<ProblemSource | "">("")
  const [severity, setSeverity] = useState<ProblemSeverity | "">("")
  const [status, setStatus] = useState<ProblemStatusFilter>("open")
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<ProblemPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const fetching = useRef(false)

  const load = useCallback(async () => {
    if (!canView || fetching.current) return
    fetching.current = true
    setError("")
    try {
      setPage(
        await fetchProblems({
          source,
          severity,
          status,
          limit: PAGE_SIZE,
          offset,
        })
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [canView, source, severity, status, offset])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // A problem log that hides new problems is worse than none: refresh quietly.
  useEffect(() => {
    if (!canView) return
    const timer = window.setInterval(() => void load(), 10_000)
    return () => window.clearInterval(timer)
  }, [canView, load])

  if (session && !canView) {
    return (
      <PageLayout>
        <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Hanya manager dan superadmin yang dapat melihat log masalah.
        </div>
      </PageLayout>
    )
  }

  const items = page?.items ?? []
  const total = page?.total ?? 0
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(offset + PAGE_SIZE, total)

  const resetOffset = () => setOffset(0)

  return (
    <PageLayout>
      <PageHeader
        actions={
          <>
            <Select
              onValueChange={(value) => {
                setLoading(true)
                resetOffset()
                setSeverity(
                  value === "any" ? "" : ((value ?? "") as ProblemSeverity | "")
                )
              }}
              value={severity || "any"}
            >
              <SelectTrigger aria-label="Tingkat" className="w-[150px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Semua tingkat</SelectItem>
                <SelectItem value="warning">Peringatan</SelectItem>
                <SelectItem value="error">Error</SelectItem>
                <SelectItem value="critical">Kritis</SelectItem>
              </SelectContent>
            </Select>
            <Select
              onValueChange={(value) => {
                setLoading(true)
                resetOffset()
                setStatus((value ?? "open") as ProblemStatusFilter)
              }}
              value={status}
            >
              <SelectTrigger aria-label="Status" className="w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Terbuka</SelectItem>
                <SelectItem value="resolved">Pulih</SelectItem>
                <SelectItem value="all">Semua status</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
              Muat ulang
            </Button>
          </>
        }
        description="Kegagalan polling device dan error aplikasi — hanya masalah, bukan aktivitas normal."
        title="Log Masalah"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sumber masalah">
        {sourceTabs.map((tab) => {
          const active = source === tab.value
          const count =
            tab.value === "poller"
              ? page?.open_poller
              : tab.value === "app"
                ? page?.open_app
                : page
                  ? page.open_poller + page.open_app
                  : undefined
          return (
            <button
              aria-selected={active}
              className={cn(
                "flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                active
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              )}
              key={tab.value || "all"}
              onClick={() => {
                setLoading(true)
                resetOffset()
                setSource(tab.value)
              }}
              role="tab"
              type="button"
            >
              {tab.label}
              {count !== undefined ? (
                <span className="font-mono text-xs tabular-nums">{count}</span>
              ) : null}
            </button>
          )
        })}
      </div>

      {loading && !page ? (
        <LoadingState label="Memuat log masalah…" />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/50 p-10 text-center">
          <CheckCircle2
            aria-hidden="true"
            className="mx-auto size-8 text-success"
          />
          <p className="mt-3 font-medium">Tidak ada masalah</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {status === "open"
              ? "Semua sistem berjalan normal."
              : "Tidak ada entri yang cocok dengan filter ini."}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-border bg-muted/30 font-mono text-xs tracking-wider text-muted-foreground uppercase">
                <tr>
                  <th className="px-6 py-3.5 font-medium">Waktu</th>
                  <th className="px-6 py-3.5 font-medium">Sumber</th>
                  <th className="px-6 py-3.5 font-medium">Tingkat</th>
                  <th className="px-6 py-3.5 font-medium">Masalah</th>
                  <th className="px-6 py-3.5 font-medium">Target</th>
                  <th className="px-6 py-3.5 font-medium">Kejadian</th>
                  <th className="px-6 py-3.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((problem) => (
                  <ProblemRow key={problem.id} problem={problem} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3.5">
            <p className="font-mono text-xs tabular-nums text-muted-foreground">
              {from}–{to} dari {total}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoading(true)
                  setOffset(Math.max(0, offset - PAGE_SIZE))
                }}
                disabled={offset === 0}
              >
                Sebelumnya
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoading(true)
                  setOffset(offset + PAGE_SIZE)
                }}
                disabled={offset + PAGE_SIZE >= total}
              >
                Berikutnya
              </Button>
            </div>
          </div>
        </div>
      )}

      {status === "open" && items.length === 0 && !loading && !error ? (
        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <TriangleAlert aria-hidden="true" className="size-3.5" />
          Riwayat masalah yang sudah pulih tersedia di filter status.
        </p>
      ) : null}
    </PageLayout>
  )
}

export default function ProblemsPage() {
  return (
    <AuthGuard>
      <ProblemsContent />
    </AuthGuard>
  )
}
