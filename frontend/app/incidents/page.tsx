"use client"

import { IncidentsBoard } from "@/components/features/incidents/incidents-board"
import { AuthGuard } from "@/components/layout/auth-guard"

export default function IncidentsPage() {
  return (
    <AuthGuard>
      <IncidentsBoard />
    </AuthGuard>
  )
}
