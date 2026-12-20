import type { Metadata } from "next"

import { AuthGuard } from "@/components/layout/auth-guard"
import { PageLayout } from "@/components/layout/page-layout"
import { Dashboard } from "@/components/features/dashboard/dashboard"

export const metadata: Metadata = { title: "Dashboard | Zentmonitor" }

export default function Page() {
  return (
    <AuthGuard>
      <PageLayout>
        <Dashboard />
      </PageLayout>
    </AuthGuard>
  )
}
