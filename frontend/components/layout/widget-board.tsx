"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from "lucide-react"

import { fetchPageLayout, savePageLayout, type PageWidget } from "@/lib/api"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

// Per-page write token: a late PUT response from an older change must not
// overwrite the newer layout. Module scope keeps it out of render state, and one
// board instance mounts per page.
const saveOrder = new Map<string, number>()

// Matches backend maxPageWidgets in backend/services/page_layouts.go.
const MAX_WIDGETS = 20

type WidgetBoardProps = {
  page: string
  title: string
  description: string
  widgets: readonly PageWidget[]
  labels: Record<string, string>
  renderWidget: (
    widget: PageWidget,
    index: number,
    editing: boolean,
    updateWidget: (id: string, patch: Partial<PageWidget>) => void
  ) => ReactNode
  toolbar?: ReactNode
  before?: ReactNode
  // hero replaces the default title block (the dashboard supplies its own
  // masthead); passing a function lets it inspect the active widgets list.
  hero?: ReactNode | ((shown: PageWidget[], editing: boolean) => ReactNode)
  // Optional per-widget grid span override inside the 12-column board grid.
  getWidgetClassName?: (
    widget: PageWidget,
    index: number,
    shown: PageWidget[],
    editing: boolean
  ) => string
  labelFor?: (widget: PageWidget) => string
  createWidget?: (widget: PageWidget) => PageWidget
  repeatableTypes?: readonly string[]
  normalize?: (widgets: PageWidget[]) => PageWidget[]
  // summary derives a short page-level line (e.g. device/metric totals) from the
  // shown widgets; rendered under the header instead of inside each widget.
  summary?: (widgets: PageWidget[]) => string | null
  editable?: boolean
  // userId selects whose layout this board reads/writes. Omit for the caller's
  // own; a superadmin passes another user's id to arrange theirs.
  userId?: string
}

// WidgetBoard owns the per-page layout (fetch, edit, reorder, save) so each page
// supplies only its widget types and renderers. The layout is per-user per page.
// Widget state beyond the entry id (a graph/card widget's config) lives on the
// entry, so two widgets of the same type never share state.
export function WidgetBoard({
  page,
  title,
  description,
  widgets: available,
  labels,
  renderWidget,
  toolbar,
  before,
  hero,
  getWidgetClassName,
  labelFor,
  createWidget,
  repeatableTypes,
  normalize,
  summary,
  editable = true,
  userId,
}: WidgetBoardProps) {
  const [saved, setSaved] = useState<PageWidget[]>([])
  const [draft, setDraft] = useState<PageWidget[]>([])
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const layout = await fetchPageLayout(page, userId)
      const next = normalize ? normalize(layout.widgets) : layout.widgets
      setSaved(next)
      setDraft(next)
      setError(null)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load layout"
      )
    } finally {
      setLoading(false)
    }
  }, [page, userId, normalize])

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(initial)
  }, [load])

  const startEdit = () => {
    setDraft(saved)
    setSaveError(null)
    setEditing(true)
  }

  const cancelEdit = () => {
    setDraft(saved)
    setSaveError(null)
    setEditing(false)
  }

  const move = (index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const persist = async (next: PageWidget[]) => {
    const key = userId ? `${page}:${userId}` : page
    const version = (saveOrder.get(key) ?? 0) + 1
    saveOrder.set(key, version)
    setSaving(true)
    setSaveError(null)
    try {
      const layout = await savePageLayout(page, next, userId)
      if (version !== saveOrder.get(key)) return false
      setSaved(layout.widgets)
      setDraft(layout.widgets)
      return true
    } catch (reason) {
      if (version !== saveOrder.get(key)) return false
      setSaveError(
        reason instanceof Error ? reason.message : "Unable to save layout"
      )
      return false
    } finally {
      if (version === saveOrder.get(key)) setSaving(false)
    }
  }

  // updateWidget patches one entry. While editing the change is a draft and only
  // lands on Save; outside editing it writes that single entry back immediately
  // so a range/interval change survives a refresh. A read-only board (a role
  // that cannot save) and a superadmin arranging another user's layout (userId
  // set) only ever write on Save: the graph widget prunes stale groups on view,
  // and auto-persisting that would 403 or mutate a layout the caller is not
  // editing.
  const updateWidget = (id: string, patch: Partial<PageWidget>) => {
    const apply = (current: PageWidget[]) =>
      current.map((widget) =>
        widget.id === id ? { ...widget, ...patch } : widget
      )
    if (editing) {
      setDraft(apply)
      return
    }
    const next = apply(saved)
    setSaved(next)
    if (!userId && editable) void persist(next)
  }

  const save = async () => {
    const ok = await persist(draft)
    if (ok) setEditing(false)
  }

  const name = (widget: PageWidget) =>
    labelFor ? labelFor(widget) : (labels[widget.type] ?? widget.type)

  const shown = editing ? draft : saved
  // Singleton types (stats, devices, health) stop being addable once on the
  // board; repeatable types (graph, card) mint a new id each time and stay addable.
  const isAddable = (widget: PageWidget) =>
    Boolean(repeatableTypes?.includes(widget.type)) ||
    !shown.some((entry) => entry.type === widget.type)
  const atLimit = shown.length >= MAX_WIDGETS
  const summaryText = summary ? summary(shown) : null
  const heroNode = typeof hero === "function" ? hero(shown, editing) : hero

  return (
    <section className="space-y-5">
      {heroNode ? (
        <>
          {heroNode}
          <div className="space-y-3 border-b-2 border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-muted-foreground">{description}</p>
                {summaryText && (
                  <p className="border-2 border-border/40 bg-muted px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide text-foreground uppercase tabular-nums">
                    {summaryText}
                  </p>
                )}
                {editing && (
                  <p className="border-2 border-border bg-primary px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide text-primary-foreground uppercase tabular-nums">
                    Mode edit · {shown.length}/{MAX_WIDGETS} widget
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
              <div className="flex flex-wrap items-center gap-2">
                {!editing && editable && (
                  <Button
                    className="min-h-11"
                    disabled={loading}
                    onClick={startEdit}
                  >
                    <Pencil aria-hidden="true" />
                    Edit tata letak
                  </Button>
                )}
                {editing && (
                  <>
                    <Button
                      className="min-h-11"
                      disabled={saving}
                      onClick={() => void save()}
                    >
                      {saving ? "Menyimpan…" : "Simpan"}
                    </Button>
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={saving}
                      onClick={cancelEdit}
                    >
                      <X aria-hidden="true" />
                      Batal
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-heading text-4xl leading-none uppercase tracking-tight">
              {title}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">{description}</p>
            {summaryText && (
              <p className="mt-1.5 inline-block border-2 border-border bg-tone-yellow px-2 py-0.5 font-mono text-[11px] font-bold text-tone-ink tabular-nums">
                {summaryText}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toolbar}
            {!editing && editable && (
              <Button className="min-h-11" disabled={loading} onClick={startEdit}>
                <Pencil aria-hidden="true" />
                Edit tata letak
              </Button>
            )}
            {editing && (
              <>
                <Button
                  className="min-h-11"
                  disabled={saving}
                  onClick={() => void save()}
                >
                  {saving ? "Menyimpan…" : "Simpan"}
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={saving}
                  onClick={cancelEdit}
                >
                  <X aria-hidden="true" />
                  Batal
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {error && <Alert variant="destructive">{error}</Alert>}

      {saveError && <Alert variant="destructive">{saveError}</Alert>}

      {before}

      {editing && (
        <div className="border-2 border-border bg-card p-4 shadow-brutal">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-bold tracking-[0.14em] text-muted-foreground uppercase">
              Tambah widget ke board
            </p>
            <span className="font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
              {shown.length} / {MAX_WIDGETS} terpasang
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {available.map((widget) => {
              const canAdd = isAddable(widget)
              if (!canAdd) {
                return (
                  <span
                    className="inline-flex min-h-10 items-center gap-1.5 border-2 border-dashed border-border/40 bg-muted/60 px-3 font-sans text-xs font-semibold text-muted-foreground"
                    key={widget.type}
                  >
                    <Check aria-hidden="true" className="size-3.5 text-success" />
                    {name(widget)}
                  </span>
                )
              }
              return (
                <Button
                  variant="outline"
                  className="min-h-10 pointer-coarse:min-h-11"
                  disabled={atLimit}
                  key={widget.type}
                  onClick={() =>
                    setDraft((current) => [
                      createWidget ? createWidget(widget) : { ...widget },
                      ...current,
                    ])
                  }
                >
                  <Plus aria-hidden="true" />
                  {name(widget)}
                </Button>
              )
            })}
          </div>
          {atLimit && (
            <p className="mt-2.5 text-xs text-warning">
              Batas maksimal {MAX_WIDGETS} widget tercapai. Hapus salah satu untuk
              menambah widget baru.
            </p>
          )}
        </div>
      )}

      {loading ? (
        <LoadingState label="Memuat tata letak…" />
      ) : shown.length === 0 ? (
        <div className="border-2 border-dashed border-border bg-card px-6 py-12 text-center">
          <h2 className="font-heading text-xl uppercase tracking-tight">
            Dashboard belum dikonfigurasi
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
            {editable
              ? "Belum ada widget yang disimpan untuk pengguna ini. Pilih widget yang ingin dipantau — grafik metrik, kartu angka, daftar device, atau kesehatan sistem."
              : "Belum ada widget yang dipasang pada dashboard ini. Hubungi superadmin untuk mengatur tata letak monitoring."}
          </p>
          {!editing && editable && (
            <Button className="mt-5 min-h-11" onClick={startEdit}>
              <Plus aria-hidden="true" />
              Edit tata letak &amp; pilih widget
            </Button>
          )}
          <div className="mx-auto mt-8 grid max-w-2xl gap-3 text-left sm:grid-cols-3">
            {[
              ["Grafik metrik", "Tren multi-device & multi-interface dengan pita outage."],
              ["Kartu metrik", "Nilai terkini per seri dalam tampilan ringkas."],
              ["Ringkasan & Health", "Status armada, tabel device, dan kesehatan poller."],
            ].map(([heading, copy]) => (
              <div
                className="border-2 border-border/35 bg-background p-3.5"
                key={heading}
              >
                <p className="text-xs font-bold text-foreground">{heading}</p>
                <p className="mt-1 text-xs leading-snug text-muted-foreground">
                  {copy}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
          {shown.map((widget, index) => {
            const spanClass =
              getWidgetClassName?.(widget, index, shown, editing) ??
              "xl:col-span-12"
            return (
              <div className={cn("min-w-0", spanClass)} key={widget.id}>
                {editing && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-b-0 border-border bg-primary px-3.5 py-1.5 text-primary-foreground">
                    <span className="font-mono text-[10px] font-bold tracking-[0.14em] uppercase tabular-nums">
                      Urutan {String(index + 1).padStart(2, "0")} /{" "}
                      {String(shown.length).padStart(2, "0")}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Naikkan ${name(widget)}`}
                        className="pointer-coarse:size-11"
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Turunkan ${name(widget)}`}
                        className="pointer-coarse:size-11"
                        disabled={index === shown.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                      <Button
                        variant="destructive"
                        size="icon-sm"
                        aria-label={`Hapus ${name(widget)}`}
                        className="pointer-coarse:size-11"
                        onClick={() =>
                          setDraft((current) =>
                            current.filter((entry) => entry.id !== widget.id)
                          )
                        }
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
                {renderWidget(widget, index, editing, updateWidget)}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
