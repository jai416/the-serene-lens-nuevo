import { cn } from "@/lib/utils"
import { cva, type VariantProps } from "class-variance-authority"

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[#88B078] text-[#1A1A1A] shadow-[0_2px_8px_rgba(136,176,120,0.3)]",
        primary: "border-transparent bg-[#88B078] text-[#1A1A1A] shadow-[0_2px_8px_rgba(136,176,120,0.3)]",
        secondary: "border-transparent bg-[#E2ECE0] text-[#666666]",
        outline: "border-[#E8E8E8] text-[#666666]",
        success: "border-transparent bg-[#88B078] text-[#1A1A1A] shadow-[0_2px_8px_rgba(136,176,120,0.3)]",
        tertiary: "border-transparent bg-[#FFF9E6] text-[#1A1A1A] shadow-[0_2px_8px_rgba(255,249,230,0.3)]",
        mint: "border-transparent bg-[#E2ECE0] text-[#1A1A1A]",
      },
    },
    defaultVariants: { variant: "default" },
  }
)

interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  // Sin role="status": es un live region ruidoso que anuncia cada badge en
  // pantalla. El significado lo da el texto que lo acompaña.
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />
}
