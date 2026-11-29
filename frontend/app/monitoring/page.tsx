import type { Metadata } from "next"

import { AuthGuard } from "@/components/base/auth-guard"
import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { Monitoring } from "@/components/monitoring/monitoring"

export const metadata: Metadata = { title: "Monitoring | Zentmonitor" }

export default function Page() {
  return (
    <AuthGuard>
      <div className="min-h-svh bg-muted/30">
        <Header />
        <div className="flex">
          <Sidebar />
          <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">
            <div className="mx-auto w-full max-w-[1600px] space-y-7">
              <Monitoring />
            </div>
          </main>
        </div>
      </div>
    </AuthGuard>
  )
}
