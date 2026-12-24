export type PushPayload = {
  title?: string
  body?: string
  url?: string
  tag?: string
}

export type PushAlert = PushPayload & {
  // Stable local identity for React keys and per-alert dismissal. Equal to tag
  // for tagged pushes; generated for untagged payloads.
  key: string
}

export type PushAlertState = {
  alerts: PushAlert[]
}

export const emptyPushAlerts: PushAlertState = { alerts: [] }

// Device-down tags are stable per target+kind, so the same tag after an ack is
// a new incident (problem resolved and opened again), not a duplicate: only
// currently visible alerts are tracked, dismissed tags are never remembered.
const MAX_ALERTS = 50
let localSeq = 0

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

// Only same-origin absolute paths are accepted as alert links; protocol-relative
// URLs, full URLs, and javascript: links are dropped.
function asSafePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return undefined
  }
  return value
}

// sanitizePushPayload narrows untrusted postMessage data before it reaches
// React state, so non-string fields cannot crash rendering or inject links.
export function sanitizePushPayload(payload: unknown): PushPayload {
  const raw =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {}
  return {
    title: asString(raw.title),
    body: asString(raw.body),
    url: asSafePath(raw.url),
    tag: asString(raw.tag),
  }
}

// applyPush adds an alert, replacing any visible alert with the same tag.
// Returns the same state object when nothing changed so callers can skip
// sound/renders.
export function applyPush(
  state: PushAlertState,
  payload: PushPayload
): PushAlertState {
  payload = sanitizePushPayload(payload)
  const tag = payload.tag || ""
  if (tag) {
    const index = state.alerts.findIndex((existing) => existing.tag === tag)
    if (index >= 0) {
      const alerts = state.alerts.slice()
      alerts[index] = { ...payload, key: tag }
      return { alerts }
    }
  }
  const alert: PushAlert = {
    ...payload,
    key: tag || `local-${++localSeq}`,
  }
  const alerts = [...state.alerts, alert]
  return { alerts: alerts.length > MAX_ALERTS ? alerts.slice(-MAX_ALERTS) : alerts }
}

// applyAck removes alerts whose keys were acknowledged. Empty or blank key
// lists are a no-op, never "acknowledge everything": untagged callers must not
// clear other alerts.
export function applyAck(
  state: PushAlertState,
  keys: string[] = []
): PushAlertState {
  const wanted = keys.filter(Boolean)
  if (!wanted.length) return state
  const alerts = state.alerts.filter((alert) => !wanted.includes(alert.key))
  if (alerts.length === state.alerts.length) return state
  return { alerts }
}
