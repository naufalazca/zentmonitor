import { AuthGuard } from "@/components/base/auth-guard"
import { Layout } from "@/components/base/layout"

export default function Page() {
  return (
    <AuthGuard>
      <Layout />
    </AuthGuard>
  )
}
