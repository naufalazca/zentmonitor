"use client"

import { ImagePlus, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<{
    src: string
    caption: string
  } | null>(null)
  const fileInputsRef = useRef<Record<string, HTMLInputElement | null>>({})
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
        if (gen !== loadGen.current) {
          for (const stale of newUrls) URL.revokeObjectURL(stale)
          return
        }
      }
      // This load is still current: swap the URL set and state atomically.
      for (const url of photoUrls.current) URL.revokeObjectURL(url)
      photoUrls.current = newUrls
      const next: Record<string, string> = {}
      for (const item of items) {
        if (!item.photo_key) continue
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
    // Deferred like the incidents board: keeps setState out of the effect body.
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

  const confirmRemove = (item: IncidentAction) => {
    setConfirmDeleteId(null)
    void mutate(() => deleteIncidentAction(incidentId, item.id))
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
          Tindakan Tim
        </p>
        {actions.length > 0 ? (
          <Badge variant="muted">{actions.length}</Badge>
        ) : null}
      </div>

      {actions.length === 0 ? (
        <div className="border-2 border-dashed border-border/60 bg-background px-3 py-3 text-xs text-muted-foreground">
          Belum ada tindakan tim.
        </div>
      ) : (
        <ol className="ml-1.5 space-y-3 border-l-2 border-border pl-4">
          {actions.map((item) => {
            const isConfirming = confirmDeleteId === item.id
            const photoUrl = photos[item.id]
            return (
              <li className="relative space-y-1.5" key={item.id}>
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 -left-[21px] size-2.5 rounded-none border border-border bg-success"
                />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm break-words">{item.action}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {item.done_by_name ?? "—"} · {formatStamp(item.created_at)}
                    </p>
                  </div>
                  {isConfirming ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        disabled={busy}
                        size="xs"
                        variant="destructive"
                        onClick={() => confirmRemove(item)}
                      >
                        Yakin?
                      </Button>
                      <Button
                        disabled={busy}
                        size="xs"
                        variant="ghost"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Batal
                      </Button>
                    </div>
                  ) : (
                    <Button
                      aria-label="Hapus tindakan"
                      className="text-muted-foreground hover:text-destructive"
                      disabled={busy}
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => setConfirmDeleteId(item.id)}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {photoUrl ? (
                    <button
                      aria-label="Perbesar foto tindakan"
                      className="inline-flex cursor-pointer items-center gap-2 border-2 border-border bg-muted p-1 pr-2.5 text-left shadow-brutal-sm transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      onClick={() =>
                        setLightbox({ src: photoUrl, caption: item.action })
                      }
                      type="button"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        alt="Foto tindakan"
                        className="h-10 w-14 border border-border object-cover"
                        src={photoUrl}
                      />
                      <span className="font-mono text-[10px] font-bold tracking-wide uppercase">
                        Lihat foto
                      </span>
                    </button>
                  ) : null}

                  <input
                    accept="image/png,image/jpeg"
                    className="hidden"
                    ref={(node) => {
                      fileInputsRef.current[item.id] = node
                    }}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) uploadPhoto(item, file)
                      event.target.value = ""
                    }}
                    type="file"
                  />
                  <Button
                    disabled={busy}
                    size="xs"
                    variant="outline"
                    onClick={() => fileInputsRef.current[item.id]?.click()}
                  >
                    <ImagePlus aria-hidden="true" className="size-3" />
                    {photoUrl ? "Ganti foto" : "Unggah foto"}
                  </Button>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <div className="flex gap-2 pt-1">
        <Input
          aria-label="Tindakan baru"
          className="h-9 min-w-0 flex-1"
          placeholder="Tulis tindakan…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              add()
            }
          }}
        />
        <Button disabled={busy || !text.trim()} onClick={add} size="default">
          Tambah
        </Button>
      </div>

      <Dialog
        open={lightbox !== null}
        onOpenChange={(next) => {
          if (!next) setLightbox(null)
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Foto Tindakan</DialogTitle>
            <DialogDescription className="break-words">
              {lightbox?.caption}
            </DialogDescription>
          </DialogHeader>
          {lightbox ? (
            <div className="overflow-hidden border-2 border-border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt={lightbox.caption}
                className="max-h-[70vh] w-full object-contain"
                src={lightbox.src}
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
