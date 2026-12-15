import { cn } from "@/lib/utils"
import { cva, type VariantProps } from "class-variance-authority"
import { cloneElement, forwardRef, isValidElement } from "react"

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "bg-[#88B078] text-[#1A1A1A] hover:bg-[#78A068] shadow-[0_4px_12px_rgba(136,176,120,0.3)] hover:shadow-[0_8px_20px_rgba(136,176,120,0.45)] rounded-full h-10 px-5 py-2",
        primary:
          "bg-[#88B078] text-[#1A1A1A] hover:bg-[#78A068] shadow-[0_4px_12px_rgba(136,176,120,0.3)] hover:shadow-[0_8px_20px_rgba(136,176,120,0.45)] rounded-full h-10 px-5 py-2",
        secondary:
          "bg-white text-[#1A1A1A] font-semibold border border-[#88B078] hover:bg-[#F8F9FA] rounded-full h-10 px-5 py-2",
        outline:
          "border border-[#E8E8E8] bg-transparent text-[#666666] font-medium hover:border-[#88B078] hover:bg-[#F8F9FA] rounded-full h-10 px-5 py-2",
        ghost: "hover:bg-[#E2ECE0] text-[#666666] hover:text-[#1A1A1A] rounded-full h-10 px-5 py-2",
        link: "text-[#666666] underline-offset-4 hover:underline hover:text-[#1A1A1A]",
        destructive:
          "bg-[#FECACA] text-[#B91C1C] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-full h-10 px-5 py-2"
      },
      size: {
        default: "h-10 px-5 py-2",
        sm: "h-10 rounded-full px-3.5 text-xs",
        lg: "h-12 rounded-full px-8 text-base",
        icon: "h-10 w-10 rounded-full"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /**
   * Ítem 2 (HTML válido): con `asChild` el Button NO pinta un <button> sino que
   * delega sus estilos y props en el hijo. Sirve para envolver un <Link> sin
   * anidar <a><button> (HTML inválido + doble foco/teclado).
   *
   * Se implementa con `cloneElement` y NO con el Slot de Radix a propósito: el
   * Slot llama a `React.createContext` en el ámbito del módulo y el runtime de
   * servidor de React (RSC) no expone esa API ⇒ importarlo desde un
   * componente de servidor rompía el `next build` con
   * "e.createContext is not a function". Este fichero además lo consumen
   * páginas de servidor por `buttonVariants`, así que no puede ser "use client".
   */
  asChild?: boolean
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, "aria-label": ariaLabel, children, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size }), className)

    if (asChild && isValidElement(children)) {
      const child = children as React.ReactElement<Record<string, unknown>>
      return cloneElement(child, {
        ...(props as Record<string, unknown>),
        "aria-label": ariaLabel,
        className: cn(classes, child.props.className as string | undefined),
        ref: ref as React.Ref<unknown>
      })
    }

    return (
      <button className={classes} ref={ref} aria-label={ariaLabel} {...props}>
        {children}
      </button>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
