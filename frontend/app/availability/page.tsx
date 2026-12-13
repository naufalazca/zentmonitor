import type { Metadata } from "next"

import { AuthGuard } from "@/components/base/auth-guard"
import { PageLayout } from "@/components/base/page-layout"
import { Availability } from "@/components/availability/availability"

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
