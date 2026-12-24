// Web Push service worker. Receives device-down notifications from the Go
// backend and focuses or opens the target page on click.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

// API origin is passed by push.ts at registration (?api=...) so the fallback
// notification icon resolves even when the API lives on another origin.
function safeApiBase() {
  const raw = new URLSearchParams(self.location.search).get("api") || ""
  try {
    return raw ? new URL(raw, self.location.origin).href.replace(/\/$/, "") : ""
  } catch {
    return ""
  }
}
const apiBase = safeApiBase()

function defaultIcon() {
  return apiBase ? `${apiBase}/api/settings/logo` : "/api/settings/logo"
}

// Notification icons may come from the app origin or the configured API origin.
function safeIcon(raw) {
  if (typeof raw !== "string" || !raw) return defaultIcon()
  try {
    const icon = new URL(raw, self.location.origin)
    if (icon.protocol !== "https:" && icon.protocol !== "http:") return defaultIcon()
    if (icon.origin === self.location.origin) return icon.href
    if (apiBase && icon.origin === new URL(apiBase).origin) return icon.href
  } catch {
    // fall through
  }
  return defaultIcon()
}

// Only same-origin URLs are allowed as notification targets. Anything else
// falls back to /problems so a crafted payload cannot open an external site.
function safeSameOriginUrl(raw, fallback = "/problems") {
  try {
    const url = new URL(typeof raw === "string" && raw ? raw : fallback, self.location.origin)
    if (url.origin !== self.location.origin) return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}

// Normalize untrusted push payload fields before forwarding to open tabs.
function normalizePayload(raw) {
  const data = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
  return {
    title: typeof data.title === "string" ? data.title : undefined,
    body: typeof data.body === "string" ? data.body : undefined,
    url: safeSameOriginUrl(data.url, "/problems"),
    tag: typeof data.tag === "string" && data.tag ? data.tag : undefined,
  }
}

// broadcastAck tells every open tab which notification tags were acknowledged.
// Empty tags never mean "acknowledge all"; skip broadcasting then.
function broadcastAck(tags = []) {
  if (!tags.length) return Promise.resolve()
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((windows) => {
      for (const win of windows) {
        win.postMessage({ type: "zentmonitor:ack", tags })
      }
    })
}

self.addEventListener("push", (event) => {
  let parsed = {}
  try {
    parsed = event.data ? event.data.json() : {}
  } catch {
    parsed = { body: event.data ? event.data.text() : "" }
  }
  const data =
    parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  const payload = normalizePayload(data)
  const title = payload.title || "Zentmonitor"
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: payload.body || "",
        icon: safeIcon(data.icon),
        tag: payload.tag,
        data: { url: payload.url },
        requireInteraction: true,
      }),
      // Open tabs get the normalized payload too so they can show an in-app
      // alert list and play a one-shot chime.
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((windows) => {
          for (const win of windows) {
            win.postMessage({ type: "zentmonitor:push", payload })
          }
        }),
    ])
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const rawTarget =
    (event.notification.data && event.notification.data.url) || "/problems"
  const target = new URL(
    safeSameOriginUrl(rawTarget, "/problems"),
    self.location.origin
  ).href
  const tags = event.notification.tag ? [event.notification.tag] : []
  event.waitUntil(
    Promise.all([
      broadcastAck(tags),
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((windows) => {
          const sameOrigin = windows.filter((win) => {
            try {
              return new URL(win.url).origin === self.location.origin
            } catch {
              return false
            }
          })
          if (!sameOrigin.length) return self.clients.openWindow(target)
          const exact = sameOrigin.find((win) => {
            const url = new URL(win.url)
            const wanted = new URL(target)
            return url.pathname === wanted.pathname && url.search === wanted.search
          })
          if (exact && "focus" in exact) return exact.focus()
          const win = sameOrigin[0]
          if ("navigate" in win) return win.navigate(target).catch(() => win.focus())
          return "focus" in win ? win.focus() : self.clients.openWindow(target)
        }),
    ])
  )
})

// Closing the OS notification counts as acknowledging it.
self.addEventListener("notificationclose", (event) => {
  const tags = event.notification.tag ? [event.notification.tag] : []
  event.waitUntil(broadcastAck(tags))
})

// In-app dismiss from one tab acknowledges the same alert in the other tabs.
self.addEventListener("message", (event) => {
  // Only accept acks from same-origin windows.
  try {
    if (event.source && event.source.url && new URL(event.source.url).origin !== self.location.origin) {
      return
    }
  } catch {
    return
  }
  if (!event.data || event.data.type !== "zentmonitor:ack") return
  const tags = Array.isArray(event.data.tags)
    ? event.data.tags.filter((tag) => typeof tag === "string" && tag)
    : []
  event.waitUntil(broadcastAck(tags))
})
