import type { Metadata } from "next"

import { AuthGuard } from "@/components/layout/auth-guard"
import { PageLayout } from "@/components/layout/page-layout"
import { Availability } from "@/components/features/availability/availability"

export const metadata: Metadata = { title: "Ketersediaan | Zentmonitor" }

export default function AvailabilityPage() {
  return (
    <AuthGuard>
      <PageLayout>
        <Availability />
      </PageLayout>
    </AuthGuard>
  )
}
