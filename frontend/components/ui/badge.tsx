import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-none border-2 px-2 py-0.5 font-mono text-[11px] font-bold whitespace-nowrap uppercase tracking-wide",
  {
    variants: {
      variant: {
        default: "border-primary bg-primary text-primary-foreground",
        success: "border-success bg-success/15 text-success",
        warning: "border-warning bg-warning/15 text-warning",
        info: "border-info bg-info/15 text-info",
        destructive: "border-destructive bg-destructive/15 text-destructive",
        muted: "border-border bg-muted text-muted-foreground",
        outline: "border-border text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant, className }))}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
