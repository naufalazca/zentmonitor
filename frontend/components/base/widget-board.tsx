"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react"

import { fetchPageLayout, savePageLayout, type PageWidget } from "@/lib/api"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"

// Per-page write token: a late PUT response from an older change must not
// overwrite the newer layout. Module scope keeps it out of render state, and one
// board instance mounts per page.
const saveOrder = new Map<string, number>()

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
  // masthead); description and summary move under it as a single meta line.
  hero?: ReactNode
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
// supplies only its widget types and renderers. The layout is global per page:
// no per-user rows. Widget state beyond the entry id (a graph widget's config)
// lives on the entry, so two widgets of the same type never share state.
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
  // board; repeatable types (graph) mint a new id each time and stay addable.
  const addable = available.filter(
    (widget) =>
      repeatableTypes?.includes(widget.type) ||
      !shown.some((entry) => entry.type === widget.type)
  )
  const summaryText = summary ? summary(shown) : null

  return (
    <section className="space-y-6">
      {hero ? (
        <>
          {hero}
          <div className="flex flex-col gap-3 border-y-2 border-border py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p className="font-mono text-[11px] text-muted-foreground">
                {description}
              </p>
              {summaryText && (
                <p className="border-2 border-border bg-foreground px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide text-background uppercase">
                  {summaryText}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {toolbar}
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
        </>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-heading text-4xl leading-none uppercase tracking-tight">
              {title}
            </h1>
            <p className="mt-3 font-mono text-xs text-muted-foreground">
              {description}
            </p>
            {summaryText && (
              <p className="mt-1.5 inline-block border-2 border-border bg-tone-yellow px-2 py-0.5 font-mono text-[11px] font-bold text-tone-ink">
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
        <div className="border-2 border-border bg-card p-6 shadow-brutal">
          <p className="font-heading text-sm uppercase tracking-wide">
            Tambah widget
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {addable.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Semua widget sudah ditampilkan.
              </p>
            ) : (
              addable.map((widget) => (
                <Button
                  variant="outline"
                  className="min-h-11"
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
              ))
            )}
          </div>
        </div>
      )}

      {loading ? (
        <LoadingState label="Memuat tata letak…" />
      ) : shown.length === 0 ? (
        <div className="border-2 border-dashed border-border bg-card px-6 py-12 text-center">
          <p className="text-sm text-muted-foreground">
            Belum ada widget. Tambahkan widget untuk memulai.
          </p>
          {!editing && editable && (
            <Button className="mt-4 min-h-11" onClick={startEdit}>
              <Pencil aria-hidden="true" />
              Edit tata letak
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {shown.map((widget, index) => (
            <div key={widget.id}>
              {editing && (
                <div className="mb-2 flex items-center justify-between gap-2 border-2 border-border bg-tone-yellow px-4 py-2 text-tone-ink">
                  <span className="font-mono text-xs font-bold uppercase">
                    {index + 1}. {name(widget)}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={`Naikkan ${name(widget)}`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={`Turunkan ${name(widget)}`}
                      disabled={index === shown.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      variant="destructive"
                      size="icon"
                      aria-label={`Hapus ${name(widget)}`}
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
          ))}
        </div>
      )}
    </section>
  )
}
