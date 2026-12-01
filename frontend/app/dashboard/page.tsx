import type { Metadata } from "next"

import { AuthGuard } from "@/components/base/auth-guard"
import { PageLayout } from "@/components/base/page-layout"
import { Dashboard } from "@/components/dashboard/dashboard"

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
