const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080"

const AUTH_KEY = "zentmonitor:token"
const SESSION_KEY = "zentmonitor:session"
export const UNAUTHORIZED_EVENT = "zentmonitor:unauthorized"

// "Remember me" stores auth in localStorage; otherwise sessionStorage.
function readAuth(key: string): string | null {
  return (
    window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key)
  )
}

function authHeader(): string | undefined {
  if (typeof window === "undefined") return undefined
  const token = readAuth(AUTH_KEY)
  return token ? `Bearer ${token}` : undefined
}

// Returns the pre-clear Authorization header so callers (logout) can await
// push cleanup before navigation; 401 paths call this with cleanup enabled.
function clearAuth(disablePush = true): string | undefined {
  if (typeof window === "undefined") return undefined
  const authorization = authHeader()
  window.localStorage.removeItem(AUTH_KEY)
  window.localStorage.removeItem(SESSION_KEY)
  window.sessionStorage.removeItem(AUTH_KEY)
  window.sessionStorage.removeItem(SESSION_KEY)
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  // 401 / session expiry and manual logout must both stop this browser from
  // receiving the previous account's pushes (shared-browser safety). Lazy
  // import avoids a static client <-> push module cycle.
  if (disablePush && authorization) {
    void import("./push")
      .then(({ disablePush: disable }) => disable(authorization))
      .catch(() => {})
  }
  return authorization
}

export class ApiError extends Error {
  status: number
  body: Record<string, unknown> | null

  constructor(
    message: string,
    status: number,
    body: Record<string, unknown> | null
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.body = body
  }
}

async function send<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const response = await sendRaw(method, path, body)
  return (await response.json().catch(() => null)) as T
}

async function sendRaw(
  method: string,
  path: string,
  body?: unknown
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers["Content-Type"] = "application/json"
  const authorization = authHeader()
  if (authorization) headers["Authorization"] = authorization

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  })
  if (!response.ok) {
    const parsed: unknown = await response.json().catch(() => null)
    if (response.status === 401) clearAuth()
    const object =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    const message =
      object && typeof object.error === "string"
        ? object.error
        : `Request failed (${response.status})`
    throw new ApiError(message, response.status, object)
  }
  return response
}

async function get<T>(path: string): Promise<T> {
  return send<T>("GET", path)
}

// saveBlob reads the filename the server chose and saves the body from an
// object URL; shared by every PDF download.
async function saveBlob(response: Response, fallback: string): Promise<void> {
  const blob = await response.blob()
  const disposition = response.headers.get("Content-Disposition") ?? ""
  const match = /filename="?([^"]+)"?/.exec(disposition)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = match?.[1] ?? fallback
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export {
  AUTH_KEY,
  SESSION_KEY,
  baseUrl,
  authHeader,
  clearAuth,
  get,
  readAuth,
  send,
  sendRaw,
  saveBlob,
}
