import { send } from "./client"

export type DiscoveryInterface = {
  index: string
  name?: string
  descr?: string
  type?: number
  speed?: number
  oper_status?: number
}

export type DiscoveryResult = {
  ok: boolean
  error?: string
  hint?: string
  groups?: string[]
  interfaces?: DiscoveryInterface[]
  vendor?: string
  profile?: string
}

export async function discoverDevice(input: {
  host: string
  version: string
  community: string
  timeout_seconds: number
}): Promise<DiscoveryResult> {
  return send<DiscoveryResult>("POST", "/api/discover", {
    ...input,
    port: 161,
    profile: "",
  })
}
