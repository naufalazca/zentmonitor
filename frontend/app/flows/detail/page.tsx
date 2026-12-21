import type { Metadata } from "next"
import { Suspense } from "react"

import { LoadingState } from "@/components/ui/spinner"
import { FlowsDetail } from "@/components/features/flows_detail/flows-detail"

export const metadata: Metadata = { title: "Detail NetFlow | Zentmonitor" }

export default function Page() {
  return (
    <Suspense fallback={<LoadingState label="Memuat detail NetFlow…" />}>
      <FlowsDetail />
    </Suspense>
  )
}
