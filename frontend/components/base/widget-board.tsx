"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react"

import { fetchPageLayout, savePageLayout, type PageWidget } from "@/lib/api"

const focusRing =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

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
  labelFor?: (widget: PageWidget) => string
  createWidget?: (widget: PageWidget) => PageWidget
  repeatableTypes?: readonly string[]
  normalize?: (widgets: PageWidget[]) => PageWidget[]
  editable?: boolean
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
  labelFor,
  createWidget,
  repeatableTypes,
  normalize,
  editable = true,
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
      const layout = await fetchPageLayout(page)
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
  }, [page, normalize])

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
    const version = (saveOrder.get(page) ?? 0) + 1
    saveOrder.set(page, version)
    setSaving(true)
    setSaveError(null)
    try {
      const layout = await savePageLayout(page, next)
      if (version !== saveOrder.get(page)) return false
      setSaved(layout.widgets)
      setDraft(layout.widgets)
      return true
    } catch (reason) {
      if (version !== saveOrder.get(page)) return false
      setSaveError(
        reason instanceof Error ? reason.message : "Unable to save layout"
      )
      return false
    } finally {
      if (version === saveOrder.get(page)) setSaving(false)
    }
  }

  // updateWidget patches one entry. While editing the change is a draft and only
  // lands on Save; outside editing it writes that single entry back immediately
  // so a range/interval change survives a refresh.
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
    void persist(next)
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

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {toolbar}
          {!editing && editable && (
            <button
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-50 ${focusRing}`}
              disabled={loading}
              onClick={startEdit}
              type="button"
            >
              <Pencil aria-hidden="true" className="size-4" />
              Edit layout
            </button>
          )}
          {editing && (
            <>
              <button
                className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-50 ${focusRing}`}
                disabled={saving}
                onClick={() => void save()}
                type="button"
              >
                {saving ? "Saving…" : "Save"}
              </button>
              <button
                className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50 ${focusRing}`}
                disabled={saving}
                onClick={cancelEdit}
                type="button"
              >
                <X aria-hidden="true" className="size-4" />
                Cancel
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300"
          role="alert"
        >
          {error}
        </div>
      )}

      {saveError && (
        <div
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300"
          role="alert"
        >
          {saveError}
        </div>
      )}

      {before}

      {editing && (
        <div className="rounded-xl border bg-background p-4 shadow-xs">
          <p className="text-sm font-medium">Tambah widget</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {addable.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Semua widget sudah ditampilkan.
              </p>
            ) : (
              addable.map((widget) => (
                <button
                  className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
                  key={widget.type}
                  onClick={() =>
                    setDraft((current) => [
                      createWidget ? createWidget(widget) : { ...widget },
                      ...current,
                    ])
                  }
                  type="button"
                >
                  <Plus aria-hidden="true" className="size-4" />
                  {name(widget)}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="rounded-xl border bg-background px-5 py-12 text-center shadow-xs">
          <p className="text-sm text-muted-foreground">
            Belum ada widget. Tambahkan widget untuk memulai.
          </p>
          {!editing && editable && (
            <button
              className={`mt-4 inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 ${focusRing}`}
              onClick={startEdit}
              type="button"
            >
              <Pencil aria-hidden="true" className="size-4" />
              Edit layout
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {shown.map((widget, index) => (
            <div key={widget.id}>
              {editing && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2">
                  <span className="text-sm font-medium">
                    {index + 1}. {name(widget)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      aria-label={`Naikkan ${name(widget)}`}
                      className={`inline-flex size-9 items-center justify-center rounded-md border bg-background transition-colors hover:bg-accent disabled:opacity-40 ${focusRing}`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      type="button"
                    >
                      <ArrowUp aria-hidden="true" className="size-4" />
                    </button>
                    <button
                      aria-label={`Turunkan ${name(widget)}`}
                      className={`inline-flex size-9 items-center justify-center rounded-md border bg-background transition-colors hover:bg-accent disabled:opacity-40 ${focusRing}`}
                      disabled={index === shown.length - 1}
                      onClick={() => move(index, 1)}
                      type="button"
                    >
                      <ArrowDown aria-hidden="true" className="size-4" />
                    </button>
                    <button
                      aria-label={`Hapus ${name(widget)}`}
                      className={`inline-flex size-9 items-center justify-center rounded-md border border-red-500/30 bg-background text-red-600 transition-colors hover:bg-red-500/10 ${focusRing}`}
                      onClick={() =>
                        setDraft((current) =>
                          current.filter((entry) => entry.id !== widget.id)
                        )
                      }
                      type="button"
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                    </button>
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
