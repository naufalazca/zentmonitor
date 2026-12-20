import type { Metadata } from "next"

import { AuthGuard } from "@/components/layout/auth-guard"
import { PageLayout } from "@/components/layout/page-layout"
import { Graph } from "@/components/features/sensors/graph"

export const metadata: Metadata = { title: "Sensor | Zentmonitor" }

export default function Page() {
  return (
    <AuthGuard>
      <PageLayout>
        <Graph />
      </PageLayout>
    </AuthGuard>
  )
}
