import type { Metadata } from "next"

import { AuthGuard } from "@/components/base/auth-guard"
import { PageLayout } from "@/components/base/page-layout"
import { Graph } from "@/components/graph/graph"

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
