import type { Metadata } from "next"

import { AuthGuard } from "@/components/layout/auth-guard"
import { PageLayout } from "@/components/layout/page-layout"
import { Monitoring } from "@/components/features/monitoring/monitoring"

export const metadata: Metadata = { title: "Monitoring | Zentmonitor" }

export default function Page() {
  return (
    <AuthGuard>
      <PageLayout>
        <Monitoring />
      </PageLayout>
    </AuthGuard>
  )
}
