"use client"

import { Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  createIncidentAction,
  deleteIncidentAction,
  fetchActionPhoto,
  fetchIncidentActions,
  uploadActionPhoto,
  type IncidentAction,
} from "@/lib/api"

const MAX_PHOTO_BYTES = 10 * 1024 * 1024

// formatStamp renders created_at for operators, e.g. "12 Des 2025 14.30".
function formatStamp(value: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value))
}

// ActionList manages the tindakan tim recorded on a stored incident. Photo
// object URLs are tracked in a ref and revoked before each reload and on
// unmount, because the authed proxy hands back a fresh blob every time.
export function ActionList({
  incidentId,
  onError,
}: {
  incidentId: string
  onError: (message: string) => void
}) {
  const [actions, setActions] = useState<IncidentAction[]>([])
  const [photos, setPhotos] = useState<Record<string, string>>({})
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const photoUrls = useRef<string[]>([])
  // Monotonic load generation: a slow fetch that resolves after a newer load
  // started must not overwrite newer state, and its URL must still be revoked.
  const loadGen = useRef(0)

  const load = useCallback(async () => {
    const gen = ++loadGen.current
    const newUrls: string[] = []
    try {
      const items = await fetchIncidentActions(incidentId)
      for (const item of items) {
        if (!item.photo_key) continue
        const url = await fetchActionPhoto(incidentId, item.id)
        newUrls.push(url)
        if (gen !== loadGen.current) return
      }
      // This load is still current: swap the URL set and state atomically.
      for (const url of photoUrls.current) URL.revokeObjectURL(url)
      photoUrls.current = newUrls
      const next: Record<string, string> = {}
      for (const item of items) {
        const url = newUrls.shift()
        if (url) next[item.id] = url
      }
      setActions(items)
      setPhotos(next)
    } catch (caught) {
      for (const url of newUrls) URL.revokeObjectURL(url)
      if (gen !== loadGen.current) return
      onError(caught instanceof Error ? caught.message : "Request failed")
    }
  }, [incidentId, onError])

  useEffect(() => {
    // Deferred like the incidents page: keeps setState out of the effect body.
    const timer = window.setTimeout(() => void load(), 0)
    return () => {
      window.clearTimeout(timer)
      for (const url of photoUrls.current) URL.revokeObjectURL(url)
      photoUrls.current = []
    }
  }, [load])

  const mutate = async (run: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await run()
      await load()
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setBusy(false)
    }
  }

  const add = () => {
    const action = text.trim()
    if (!action) return
    void mutate(async () => {
      await createIncidentAction(incidentId, action)
      setText("")
    })
  }

  const uploadPhoto = (item: IncidentAction, file: File) => {
    if (file.size > MAX_PHOTO_BYTES) {
      onError("Ukuran foto maksimal 10MB.")
      return
    }
    void mutate(() => uploadActionPhoto(incidentId, item.id, file))
  }

  const remove = (item: IncidentAction) => {
    if (!window.confirm("Hapus tindakan ini?")) return
    void mutate(() => deleteIncidentAction(incidentId, item.id))
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-muted-foreground">Tindakan Tim</p>
      {actions.length === 0 ? (
        <p className="text-xs text-muted-foreground">Belum ada tindakan.</p>
      ) : (
        <ul className="space-y-2">
          {actions.map((item) => (
            <li
              className="rounded-none border-2 border-border bg-card p-2"
              key={item.id}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm break-words">{item.action}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    — {item.done_by_name ?? "—"}, {formatStamp(item.created_at)}
                  </p>
                </div>
                <Button
                  aria-label="Hapus tindakan"
                  disabled={busy}
                  size="sm"
                  variant="ghost"
                  onClick={() => remove(item)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              {photos[item.id] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt="Foto tindakan"
                  className="mt-1 h-16 w-16 rounded object-cover"
                  src={photos[item.id]}
                />
              ) : null}
              <div className="mt-1 flex items-center gap-2">
                <input
                  accept="image/png,image/jpeg"
                  className="hidden"
                  id={`action-photo-${item.id}`}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) uploadPhoto(item, file)
                    event.target.value = ""
                  }}
                  type="file"
                />
                <Button
                  disabled={busy}
                  onClick={() =>
                    document
                      .getElementById(`action-photo-${item.id}`)
                      ?.click()
                  }
                  size="sm"
                  variant="ghost"
                >
                  Unggah Foto
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          className="h-8 min-w-0 flex-1"
          placeholder="Tulis tindakan…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") add()
          }}
        />
        <Button disabled={busy || !text.trim()} onClick={add} size="sm">
          Tambah
        </Button>
      </div>
    </div>
  )
}
