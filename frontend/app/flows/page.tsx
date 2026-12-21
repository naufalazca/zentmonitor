import type { Metadata } from "next"

import { Flows } from "@/components/features/flows/flows"

export const metadata: Metadata = { title: "NetFlow | Zentmonitor" }

export default function Page() {
  return <Flows />
}
