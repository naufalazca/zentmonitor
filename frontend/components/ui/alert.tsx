import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const alertVariants = cva(
  "rounded-none border-2 px-4 py-3 text-sm font-medium shadow-brutal-sm [&:has(svg)]:pl-3",
  {
    variants: {
      variant: {
        destructive:
          "border-destructive bg-destructive/10 text-destructive",
        warning: "border-warning bg-warning/10 text-warning",
        info: "border-info bg-info/10 text-info",
        success: "border-success bg-success/10 text-success",
        muted: "border-border bg-card text-muted-foreground",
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
