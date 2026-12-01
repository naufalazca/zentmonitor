import { CheckCircle2, CircleHelp, XCircle } from "lucide-react"

import { Badge } from "@/components/ui/badge"

export type StatusVariant = "success" | "destructive" | "warning" | "muted"

const defaultIcon: Record<StatusVariant, typeof CheckCircle2 | null> = {
  success: CheckCircle2,
  destructive: XCircle,
  warning: CircleHelp,
  muted: CircleHelp,
}

export function StatusBadge({
  variant,
  children,
  showIcon = true,
  className,
}: {
  variant: StatusVariant
  children: React.ReactNode
  showIcon?: boolean
  className?: string
}) {
  const Icon = defaultIcon[variant]
  return (
    <Badge variant={variant} className={className}>
      {showIcon && Icon ? (
        <Icon aria-hidden="true" className="size-3.5" />
      ) : null}
      {children}
    </Badge>
  )
}
