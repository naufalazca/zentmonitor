"use client"

import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/layout/auth-guard"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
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

// Base UI Select renders the raw value in the trigger unless it is given the
// label table, which is why the triggers read "any"/"open" without these.
const severityItems = {
  any: "Semua tingkat",
  warning: "Peringatan",
  error: "Error",
  critical: "Kritis",
}

const statusItems = {
  open: "Terbuka",
  resolved: "Pulih",
  all: "Semua status",
}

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

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground">{children}</span>
    </span>
  )
}

function ProblemRow({ problem }: { problem: Problem }) {
  const [open, setOpen] = useState(false)
  const severity = severityMeta[problem.severity] ?? severityMeta.error
  const resolved = problem.resolved_at !== null

  return (
    <li>
      <button
        aria-expanded={open}
        className="flex w-full items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        {open ? (
          <ChevronDown aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{kindLabel[problem.kind] ?? problem.kind}</span>
            <Badge variant={severity.variant}>{severity.label}</Badge>
            <span className="ml-auto">
              <Badge variant={resolved ? "success" : "warning"}>
                {resolved ? "Pulih" : "Terbuka"}
              </Badge>
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
            {problem.message}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <Meta label="Waktu">
              <span className="font-mono tabular-nums">{formatTime(problem.last_seen)}</span>
            </Meta>
            <Meta label="Sumber">{problem.source === "poller" ? "Poller" : "Aplikasi"}</Meta>
            <Meta label="Target">
              {problem.target_name ?? "—"}
            </Meta>
            <Meta label="Kejadian">
              <span className="font-mono tabular-nums">{problem.occurrences}×</span>
            </Meta>
          </div>
        </div>
      </button>
      {open && (
        <div className="border-t-2 border-border bg-muted px-5 py-4 pl-12">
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
                <pre className="max-h-64 overflow-auto rounded-none border-2 border-border bg-card p-3 font-mono text-xs break-words whitespace-pre-wrap">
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
        </div>
      )}
    </li>
  )
}

function ProblemsContent() {
  const session = useSession()
  const canView =
    session?.role === "superadmin" || session?.role === "manager"

  const [source, setSource] = useState<ProblemSource | "">("")
  const [severity, setSeverity] = useState<ProblemSeverity | "">("")
  // Every status by default: a resolved problem is still part of the log, and
  // an "open"-only default made a fixed issue look like it had vanished.
  const [status, setStatus] = useState<ProblemStatusFilter>("all")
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
        <div className="border-2 border-border bg-card shadow-brutal p-8 text-center text-sm text-muted-foreground">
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
          <Button
            variant="outline"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            Muat ulang
          </Button>
        }
        description="Kegagalan polling device dan error aplikasi — hanya masalah, bukan aktivitas normal."
        title="Log Masalah"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          aria-label="Sumber masalah"
          className="inline-flex items-center gap-1 border-2 border-border bg-card p-1 shadow-brutal-sm"
          role="tablist"
        >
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
                  "flex h-7 items-center gap-1.5 border-2 border-transparent px-3 font-mono text-xs font-bold uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active
                    ? "border-border bg-primary text-primary-foreground shadow-brutal-sm"
                    : "text-muted-foreground hover:border-border hover:text-foreground"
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
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {count}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            items={severityItems}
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
            items={statusItems}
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
        </div>
      </div>

      {loading && !page ? (
        <LoadingState label="Memuat log masalah…" />
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center rounded-none border-2 border-dashed border-border bg-card px-6 py-12 text-center">
          <CheckCircle2
            aria-hidden="true"
            className="size-6 text-success"
          />
          <p className="mt-3 font-medium">Tidak ada masalah</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {status === "open"
              ? "Semua sistem berjalan normal. Masalah yang sudah pulih ada di filter status."
              : "Tidak ada entri yang cocok dengan filter ini."}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
          <ul className="divide-y-2 divide-border text-sm">
            {items.map((problem) => (
              <ProblemRow key={problem.id} problem={problem} />
            ))}
          </ul>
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
