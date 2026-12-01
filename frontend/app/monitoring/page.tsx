import type { Metadata } from "next"

import { AuthGuard } from "@/components/base/auth-guard"
import { PageLayout } from "@/components/base/page-layout"
import { Monitoring } from "@/components/monitoring/monitoring"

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
