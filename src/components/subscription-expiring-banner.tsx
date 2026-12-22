"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { AlertTriangle, X } from "lucide-react"
import { getPlanLabel } from "@/lib/utils"

/**
 * M3.5.23 · Banner de "tu plan está por vencer".
 *
 * Reutiliza `GET /api/user/subscription` (no crea endpoint nuevo) y muestra el
 * aviso solo si:
 *   - la suscripción está `active`,
 *   - faltan ≤3 días para `currentPeriodEnd`.
 *
 * Se puede descartar; la dismissal se guarda por fecha de fin de período, así
 * que un período nuevo vuelve a mostrar el banner.
 */
type Subscription = {
  plan: string
  status: string
  provider: string
  currentPeriodEnd: string | null
}

const WARNING_DAYS = 3
const DAY_MS = 24 * 60 * 60 * 1000

export function SubscriptionExpiringBanner({ locale }: { locale: string }) {
  const [dismissed, setDismissed] = useState(true)
  const [sub, setSub] = useState<Subscription | null>(null)

  useEffect(() => {
    let cancelled = false

    fetch("/api/user/subscription", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return
        const subscription: Subscription | null = data?.data?.subscription || data?.subscription || null
        if (!subscription) return
        if (subscription.status !== "active") return
        if (!subscription.currentPeriodEnd) return

        const remaining = new Date(subscription.currentPeriodEnd).getTime() - Date.now()
        if (remaining < 0 || remaining > WARNING_DAYS * DAY_MS) return

        const key = `subexpiry_${subscription.currentPeriodEnd}`
        let seen: string[] = []
        try {
          seen = JSON.parse(localStorage.getItem("subexpiry_seen") || "[]") as string[]
        } catch {
          seen = []
        }
        if (seen.includes(key)) return

        setSub(subscription)
        setDismissed(false)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [])

  if (dismissed || !sub?.currentPeriodEnd) return null

  const handleDismiss = () => {
    const key = `subexpiry_${sub.currentPeriodEnd}`
    let seen: string[] = []
    try {
      seen = JSON.parse(localStorage.getItem("subexpiry_seen") || "[]") as string[]
    } catch {
      seen = []
    }
    seen.push(key)
    try {
      localStorage.setItem("subexpiry_seen", JSON.stringify(seen))
    } catch {}
    setDismissed(true)
  }

  const end = new Date(sub.currentPeriodEnd).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", {
    day: "numeric",
    month: "long"
  })

  // Nombre legible del plan (antes salía el ID crudo, p. ej. "PREMIUM_ANNUAL")
  const planName = getPlanLabel(sub.plan)
  const title =
    locale === "en"
      ? `Your ${planName} plan ends on ${end}`
      : `Tu plan ${planName} termina el ${end}`

  const message =
    locale === "en"
      ? "There is no automatic renewal. Buy the plan again to keep your access."
      : "No hay renovación automática ni cargos recurrentes. Vuelve a comprarlo para mantener el acceso."

  const cta = locale === "en" ? "Renew now" : "Renovar ahora"

  return (
    <div className="relative overflow-hidden rounded-xl bg-amber-50 border border-amber-200 p-4 mb-6">
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg bg-amber-200/40 flex items-center justify-center shrink-0 mt-0.5">
          <AlertTriangle className="w-4 h-4 text-amber-700" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-[#1A1A1A]">{title}</p>
          <p className="text-xs text-[#666666] mt-0.5">{message}</p>
          <Link
            href="/pricing"
            className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-amber-800 underline hover:no-underline"
          >
            {cta}
          </Link>
        </div>
        <button
          onClick={handleDismiss}
          aria-label={locale === "en" ? "Dismiss" : "Descartar"}
          className="shrink-0 text-[#6B6B6B] hover:text-[#666666] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
