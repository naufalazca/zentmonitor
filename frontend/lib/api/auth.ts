import type { Role, Session } from "./types"
import { ApiError, AUTH_KEY, baseUrl, clearAuth, readAuth, SESSION_KEY } from "./client"

// "Remember me" stores auth in localStorage; otherwise sessionStorage.
export function isLoggedIn(): boolean {
  return typeof window !== "undefined" && !!readAuth(AUTH_KEY)
}

// getSession reads the cached login result. The role here only drives which
// controls the UI shows; the Go API re-checks the JWT role on every request.
export function getSession(): Session | null {
  if (typeof window === "undefined") return null
  const raw = readAuth(SESSION_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as Session
  } catch {
    return null
  }
}

export async function login(
  username: string,
  password: string,
  remember = false
): Promise<Session> {
  const response = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
    cache: "no-store",
  })
  const parsed: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const object =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    const message =
      object && typeof object.error === "string"
        ? object.error
        : `Login gagal (${response.status})`
    throw new ApiError(message, response.status, object)
  }
  const body = parsed as {
    token: string
    username: string
    role: Role
    corporate_id: string | null
  }
  const session: Session = {
    username: body.username,
    role: body.role,
    corporateId: body.corporate_id ?? null,
  }
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(AUTH_KEY)
    window.localStorage.removeItem(SESSION_KEY)
    window.sessionStorage.removeItem(AUTH_KEY)
    window.sessionStorage.removeItem(SESSION_KEY)
    const store = remember ? window.localStorage : window.sessionStorage
    store.setItem(AUTH_KEY, body.token)
    store.setItem(SESSION_KEY, JSON.stringify(session))
  }
  return session
}

export function logout(): void {
  clearAuth()
}

export type { Role }

export const ROLE_LABELS: Record<Role, string> = {
  superadmin: "Superadmin",
  manager: "Manager",
  client: "Client",
}
