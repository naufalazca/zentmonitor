import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const alertVariants = cva(
  "rounded-lg border px-4 py-3 text-sm [&:has(svg)]:pl-3",
  {
    variants: {
      variant: {
        destructive: "border-destructive/30 bg-destructive/10 text-destructive",
        warning: "border-warning/40 bg-warning/10 text-warning",
        info: "border-info/30 bg-info/10 text-info",
        success: "border-success/30 bg-success/10 text-success",
        muted: "border-border bg-muted/40 text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "muted",
    },
  }
)

function Alert({
  className,
  variant,
  role = "alert",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role={role}
      className={cn(alertVariants({ variant, className }))}
      {...props}
    />
  )
}

export { Alert, alertVariants }
