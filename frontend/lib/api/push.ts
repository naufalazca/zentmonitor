import { get, send } from "./client"

export type PushConfig = {
  enabled: boolean
  public_key: string
}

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

// currentPushSubscription returns the active browser subscription, if any.
export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const registration = await navigator.serviceWorker.getRegistration("/")
  if (!registration) return null
  return registration.pushManager.getSubscription()
}

// enablePush asks permission, subscribes the browser and stores the endpoint
// on the server for the logged-in user.
export async function enablePush(): Promise<void> {
  const config = await fetchPushConfig()
  if (!config.enabled || !config.public_key) {
    throw new Error("Notifikasi push belum dikonfigurasi di server")
  }
  const permission = await Notification.requestPermission()
  if (permission !== "granted") {
    throw new Error("Izin notifikasi ditolak browser")
  }
  await navigator.serviceWorker.register("/sw.js", { scope: "/" })
  // register() resolves while the worker is still installing; pushManager only
  // works once a worker is active for this page.
  const registration = await navigator.serviceWorker.ready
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

// disablePush unsubscribes the browser and removes the stored endpoint.
export async function disablePush(): Promise<void> {
  const subscription = await currentPushSubscription()
  if (!subscription) return
  const endpoint = subscription.endpoint
  // Delete server-side first so a failed request keeps the local subscription
  // (and the toggle) consistent with the server row.
  await send("DELETE", "/api/push/subscriptions", { endpoint })
  await subscription.unsubscribe()
}

// sendTestPush asks the server to push a test notification to this browser.
export async function sendTestPush(): Promise<void> {
  await send("POST", "/api/push/test")
}
