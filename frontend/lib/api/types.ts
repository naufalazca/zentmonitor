export type Role = "superadmin" | "manager" | "client"

export type Session = {
  username: string
  role: Role
  corporateId: string | null
}
