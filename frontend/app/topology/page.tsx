"use client"

import { TopologyPageContent } from "@/components/features/topology/topology-page"
import { AuthGuard } from "@/components/layout/auth-guard"

export default function TopologyPage() {
  return (
    <AuthGuard>
      <TopologyPageContent />
    </AuthGuard>
  )
}
