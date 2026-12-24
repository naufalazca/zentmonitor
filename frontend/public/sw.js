// Web Push service worker. Receives device-down notifications from the Go
// backend and focuses or opens the target page on click.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : "" }
  }
  const title = data.title || "Zentmonitor"
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: data.body || "",
        icon: data.icon || "/api/settings/logo",
        tag: data.tag || undefined,
        data: { url: data.url || "/problems" },
      }),
      // Open tabs get the payload too so they can show an in-app banner and
      // play a beep (OS notification sound is controlled by OS/browser).
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((windows) => {
          for (const win of windows) {
            win.postMessage({ type: "zentmonitor:push", payload: data })
          }
        }),
    ])
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const target = new URL(
    (event.notification.data && event.notification.data.url) || "/",
    self.location.origin
  ).href
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        for (const win of windows) {
          if (win.url === target && "focus" in win) return win.focus()
        }
        return self.clients.openWindow(target)
      })
  )
})
