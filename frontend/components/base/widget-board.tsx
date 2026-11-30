"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react"

import { fetchPageLayout, savePageLayout } from "@/lib/api"

const focusRing =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

type WidgetBoardProps<T extends string> = {
  page: string
  title: string
  description: string
  widgets: readonly T[]
  labels: Partial<Record<T, string>>
  renderWidget: (widget: T, index: number, editing: boolean) => ReactNode
  toolbar?: ReactNode
  before?: ReactNode
  labelFor?: (widget: T) => string
  createWidget?: (widget: T) => T
  normalize?: (widgets: T[]) => T[]
  editable?: boolean
}

// WidgetBoard owns the per-page layout (fetch, edit, reorder, save) so each page
// supplies only its widget types and renderers. The layout is global per page:
// no per-user rows.
export function WidgetBoard<T extends string>({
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
  normalize,
  editable = true,
}: WidgetBoardProps<T>) {
  const [saved, setSaved] = useState<T[]>([])
  const [draft, setDraft] = useState<T[]>([])
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const saveVersion = useRef(0)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const layout = await fetchPageLayout<T>(page)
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

  const save = async () => {
    const version = ++saveVersion.current
    setSaving(true)
    setSaveError(null)
    try {
      const layout = await savePageLayout<T>(page, draft)
      if (version !== saveVersion.current) return
      setSaved(layout.widgets)
      setDraft(layout.widgets)
      setEditing(false)
    } catch (reason) {
      if (version !== saveVersion.current) return
      setSaveError(
        reason instanceof Error ? reason.message : "Unable to save layout"
      )
    } finally {
      if (version === saveVersion.current) setSaving(false)
    }
  }

  const name = (widget: T) =>
    labelFor ? labelFor(widget) : (labels[widget] ?? String(widget))

  const shown = editing ? draft : saved
  const addable = available.filter(
    (widget) => createWidget || !draft.includes(widget)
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
                  key={widget}
                  onClick={() =>
                    setDraft((current) => [
                      createWidget ? createWidget(widget) : widget,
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
            <div key={widget}>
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
                          current.filter((_, i) => i !== index)
                        )
                      }
                      type="button"
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                    </button>
                  </div>
                </div>
              )}
              {renderWidget(widget, index, editing)}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
