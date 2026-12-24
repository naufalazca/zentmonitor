import { authHeader, baseUrl, get, send } from "./client"

export type PushConfig = {
  enabled: boolean
  public_key: string
}

export type PushPermission =
  | "unsupported"
  | "unconfigured"
  | "default"
  | "granted"
  | "denied"

export function fetchPushConfig(): Promise<PushConfig> {
  return get<PushConfig>("/api/push/key")
}

// urlBase64ToUint8Array decodes the VAPID public key (base64url) into the
// Uint8Array applicationServerKey expects.
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/")
  const raw = window.atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function sameKey(
  existing: ArrayBuffer | null | undefined,
  wanted: Uint8Array
): boolean {
  if (!existing) return false
  const bytes = new Uint8Array(existing)
  if (bytes.length !== wanted.length) return false
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== wanted[i]) return false
  }
  return true
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  )
}

const SW_READY_TIMEOUT_MS = 15000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error("Service worker tidak aktif. Muat ulang halaman lalu coba lagi.")),
      ms
    )
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        window.clearTimeout(timer)
        reject(error)
      }
    )
  })
}

// swUrl includes the API base so the worker can resolve cross-origin assets
// (logo icon); the query also busts the worker script cache on rebuild base.
function swUrl(): string {
  return `/sw.js?api=${encodeURIComponent(baseUrl)}`
}

async function subscribeWith(config: PushConfig): Promise<void> {
  await navigator.serviceWorker.register(swUrl(), { scope: "/" })
  // register() resolves while worker still installing; pushManager only
  // works once worker active for this page. Time out so a broken worker never
  // leaves the shared inflight promise pending forever.
  const registration = await withTimeout(
    navigator.serviceWorker.ready,
    SW_READY_TIMEOUT_MS
  )
  const applicationServerKey = urlBase64ToUint8Array(config.public_key)
  let existing = await registration.pushManager.getSubscription()
  // After a VAPID key rotation the old subscription is bound to the old key;
  // subscribing again with the current key would fail until it is dropped.
  if (existing && !sameKey(existing.options.applicationServerKey, applicationServerKey)) {
    await existing.unsubscribe()
    existing = null
  }
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    }))
  const json = subscription.toJSON()
  await send("POST", "/api/push/subscriptions", {
    endpoint: json.endpoint,
    keys: json.keys,
  })
}

// disablePush unsubscribes the browser and removes the stored endpoint for the
// current user (called on logout so a shared browser stops receiving pushes
// for the previous account). authorization is captured before logout clears
// the token; keepalive lets the DELETE finish during navigation to /login.
export async function disablePush(authorization?: string): Promise<void> {
  if (!pushSupported()) return
  const auth = authorization ?? authHeader()
  const registration = await navigator.serviceWorker.getRegistration("/")
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  const endpoint = subscription.endpoint
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (auth) headers["Authorization"] = auth
  // Stop local delivery first, then delete the server row. If the DELETE fails
  // (tab closes, 401, network), the stale row is pruned on the next 404/410.
  try {
    await subscription.unsubscribe()
  } catch {
    // keep going; server cleanup below still runs
  }
  if (auth) {
    try {
      await fetch(`${baseUrl}/api/push/subscriptions`, {
        method: "DELETE",
        headers,
        body: JSON.stringify({ endpoint }),
        keepalive: true,
      })
    } catch {
      // best effort; server row is pruned on the next 404/410
    }
  }
}

let inflight: Promise<PushPermission> | null = null
let inflightPrompt = false

async function doAutoSubscribe(prompt: boolean): Promise<PushPermission> {
  if (!pushSupported()) return "unsupported"
  let permission = Notification.permission
  // Ask for permission before any await so the prompt runs inside the caller's
  // user gesture; awaiting fetch config first can expire transient activation.
  if (prompt && permission === "default") {
    permission = await Notification.requestPermission()
  }
  if (permission === "default") {
    const config = await fetchPushConfig()
    if (!config.enabled || !config.public_key) return "unconfigured"
    return "default"
  }
  if (permission !== "granted") return "denied"
  const config = await fetchPushConfig()
  if (!config.enabled || !config.public_key) return "unconfigured"
  await subscribeWith(config)
  return "granted"
}

// autoSubscribePush keeps this browser subscribed with no enable/disable
// toggle: it re-registers whenever permission is already granted and only
// requests permission when prompt is true (from a user gesture).
export async function autoSubscribePush(prompt = false): Promise<PushPermission> {
  if (inflight) {
    const wasPrompt = inflightPrompt
    const result = await inflight
    if (!prompt || result !== "default" || wasPrompt) return result
    // Retry once non-prompt call finished; re-enter so concurrent callers
    // share the new prompt request instead each calling requestPermission.
    return autoSubscribePush(prompt)
  }
  inflightPrompt = prompt
  inflight = doAutoSubscribe(prompt).finally(() => {
    inflight = null
    inflightPrompt = false
  })
  return inflight
}

// sendTestPush asks server push test notification browser.
export async function sendTestPush(): Promise<void> {
  await send("POST", "/api/push/test")
}
