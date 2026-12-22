"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, Compass } from "lucide-react"
import { t } from "@/lib/locale/translations"
import { formatGuideTemplate, guideCauseKey } from "@/lib/guide-copy"
import type { GuideTextKey, GuideUrgency } from "@/lib/guide-copy"

/**
 * "Tu siguiente paso" — tarjeta discreta del dashboard.
 *
 * Muestra los pasos que devuelve `GET /api/user/guide` (la decisión vive en
 * `@/lib/user-guide`, puro y testeable). Si el usuario no tiene nada
 * pendiente, la tarjeta NO se pinta: no se molesta a quien ya está al día.
 *
 * Todos los textos salen del diccionario (`t`): no hay strings sueltas.
 */

interface GuideStep {
  id: string
  titleKey: GuideTextKey
  descriptionKey: GuideTextKey
  actionLabelKey: GuideTextKey
  href: string
  urgency: GuideUrgency
  params?: Record<string, string | number>
  meta?: { cause?: "timeout" | "rateLimit" | "badPhoto" | "provider" | "unknown" }
}

/** Forma de la respuesta de `GET /api/user/guide` (`ok()` envuelve en `data`). */
interface GuidePayload {
  success?: boolean
  data?: {
    steps?: GuideStep[]
  }
}

const URGENCY_STYLE: Record<GuideUrgency, string> = {
  high: "bg-[#FCEAA6] text-[#8A6A1F]",
  medium: "bg-[#E2ECE0] text-[#4F7A3A]",
  low: "bg-[#F3F4F6] text-[#6B6B6B]"
}

export function NextStepsCard({ locale }: { locale: "en" | "es" }) {
  const [steps, setSteps] = useState<GuideStep[] | null>(null)

  useEffect(() => {
    let cancelled = false

    fetch("/api/user/guide", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GuidePayload | null) => {
        if (cancelled) return
        const list = data?.data?.steps
        setSteps(Array.isArray(list) ? list : [])
      })
      .catch(() => {
        if (!cancelled) setSteps([])
      })

    return () => {
      cancelled = true
    }
  }, [])

  if (!steps || steps.length === 0) return null

  return (
    <section
      aria-label={t("guide.title", locale)}
      className="rounded-xl border border-[#E8E8E8]/60 bg-white p-5 shadow-[0_2px_16px_rgba(0,0,0,0.04)]"
    >
      <div className="mb-4 flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-[#E2ECE0] flex items-center justify-center shrink-0">
          <Compass className="w-4 h-4 text-[#4F7A3A]" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#1A1A1A]">{t("guide.title", locale)}</h2>
          <p className="text-xs text-[#666666]">{t("guide.subtitle", locale)}</p>
        </div>
      </div>

      <ul className="space-y-3">
        {steps.map((step) => {
          const params: Record<string, string | number> = { ...(step.params || {}) }
          if (step.meta?.cause) {
            params.cause = t(guideCauseKey(step.meta.cause), locale)
          }

          return (
            <li
              key={step.id}
              className="rounded-xl border border-[#EFEFEF] bg-[#FCFCFD] p-4 flex flex-col sm:flex-row sm:items-center gap-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-medium text-[#1A1A1A]">
                    {t(step.titleKey, locale)}
                  </p>
                  <span
                    className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
                      URGENCY_STYLE[step.urgency] || URGENCY_STYLE.low
                    }`}
                  >
                    {t(`guide.urgency.${step.urgency}`, locale)}
                  </span>
                </div>
                <p className="text-xs text-[#666666] mt-1">
                  {formatGuideTemplate(t(step.descriptionKey, locale), params)}
                </p>
              </div>
              <Link
                href={step.href}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4F7A3A] hover:text-[#3C5E2C] whitespace-nowrap shrink-0 self-start sm:self-center"
              >
                {t(step.actionLabelKey, locale)}
                <ArrowRight className="w-3 h-3" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default NextStepsCard
