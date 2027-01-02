import type { Metadata } from "next"

import { SlaBoard } from "@/components/features/sla/sla-board"
import { AuthGuard } from "@/components/layout/auth-guard"
import { PageLayout } from "@/components/layout/page-layout"

export const metadata: Metadata = { title: "SLA | Zentmonitor" }

export default function SlaPage() {
  return (
    <AuthGuard>
      <PageLayout>
        <SlaBoard />
      </PageLayout>
    </AuthGuard>
  )
}
