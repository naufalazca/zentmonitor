import { get, send } from "./client"
import { type Role } from "./types"

export type User = {
  id: string
  username: string
  role: Role
  corporate_id: string | null
  created_at: string
}

export type UserInput = {
  username: string
  password?: string
  role: Role
  corporate_id: string | null
}

export async function fetchUsers(): Promise<User[]> {
  const body = await get<unknown>("/api/users")
  if (!Array.isArray(body)) throw new Error("Invalid API response")
  return body as User[]
}

export async function createUser(input: UserInput): Promise<User> {
  return send<User>("POST", "/api/users", input)
}

export async function deleteUser(id: string): Promise<void> {
  await send<unknown>("DELETE", `/api/users/${encodeURIComponent(id)}`)
}
