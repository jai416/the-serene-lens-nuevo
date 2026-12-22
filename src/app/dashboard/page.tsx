"use client"

import { useSession } from "next-auth/react"
import { redirect, usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Scan,
  History,
  Droplets,
  Beaker,
  ArrowRight,
  Sparkles,
  Sun,
  ChevronRight,
  TrendingUp,
  Shield,
  Bell,
  Crown
} from "lucide-react"
import { formatDate } from "@/lib/utils"
import { CardSkeleton } from "@/components/ui/skeleton"
import { toast } from "sonner"
import { useLocale } from "@/lib/locale/locale-context"
import { t } from "@/lib/locale/translations"
import { WhatsNewBanner } from "@/components/whats-new-banner"
import { SubscriptionExpiringBanner } from "@/components/subscription-expiring-banner"
import { EvolutionChart } from "@/components/evolution-chart"
import { NextStepsCard } from "@/components/guide/next-steps-card"

interface Analysis {
  id: string
  skinType: string | null
  createdAt: string
}

interface EvolutionPoint {
  date: string
  texture?: string
  shine?: string
  pores?: string
  uniformity?: string
  apparentSensitivity?: string
  apparentOil?: string
}

// Misma forma que devuelve GET /api/user/evolution y que consume
// EvolutionChart (ver src/app/dashboard/history/page.tsx).
interface EvolutionResult {
  points: EvolutionPoint[]
  trends: Record<string, string>
  totalAnalyses: number
}

interface Usage {
  plan: string
  isUnlimited: boolean
  monthlyLimit: number
  monthlyUsed: number
  monthlyRemaining: number
  totalRemaining: number | null
}

export default function DashboardPage() {
  const pathname = usePathname()
  const { data: session, status } = useSession()
  const { locale } = useLocale()
  const [analyses, setAnalyses] = useState<Analysis[]>([])
  const [usage, setUsage] = useState<Usage | null>(null)
  // Evolución real del usuario (GET /api/user/evolution). Antes este bloque
  // pintaba datos inventados; ahora se dibuja lo que devuelve la API.
  const [evolution, setEvolution] = useState<EvolutionResult | null>(null)
  const [evolutionLoading, setEvolutionLoading] = useState(true)
  const [evolutionError, setEvolutionError] = useState(false)
  const [evolutionRetry, setEvolutionRetry] = useState(0)

  useEffect(() => {
    if (session) {
      fetch("/api/analysis")
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => {
          const raw = data?.data?.analyses ?? data.analyses
          setAnalyses(Array.isArray(raw) ? raw : [])
        })
        .catch(() => toast.error(t("dashboard.errorLoading", locale)))

      fetch("/api/user/usage")
        .then((res) => (res.ok ? res.json() : { usage: null }))
        .then((data) => setUsage(data?.data?.usage || data.usage))
        .catch(() => {})
    }
  }, [session])

  // Datos del gráfico de evolución (mismo endpoint que /dashboard/history).
  // Si la API falla se marca el error para poder mostrar un estado vacío
  // honesto en lugar de inventar cifras.
  useEffect(() => {
    if (!session) return
    const controller = new AbortController()
    setEvolutionLoading(true)
    fetch("/api/user/evolution", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("evolution_error"))))
      .then((d) => {
        const ev = d?.data || d
        if (ev && typeof ev === "object" && Array.isArray(ev.points)) {
          setEvolution(ev as EvolutionResult)
          setEvolutionError(false)
        } else {
          setEvolution(null)
          setEvolutionError(false)
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setEvolution(null)
        setEvolutionError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setEvolutionLoading(false)
      })
    return () => controller.abort()
  }, [session, evolutionRetry])

  if (status === "loading") {
    return (
      <div className="px-4 py-8">
        <div className="max-w-6xl mx-auto space-y-6">
          <CardSkeleton />
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
          <CardSkeleton />
        </div>
      </div>
    )
  }

  if (!session) {
    redirect("/login?callbackUrl=" + encodeURIComponent(pathname))
  }

  const latestAnalysis = analyses[0]
  const hasAnalyses = analyses.length > 0

  const user = session.user
  const isFree = user.plan === "FREE" || user.plan === "ESSENTIAL"

  return (
    <div className="px-4 py-6 md:py-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* What's New Banner */}
        <WhatsNewBanner locale={locale} />

        {/* Aviso de suscripción por vencer (M3.5.23) */}
        <SubscriptionExpiringBanner locale={locale} />

        {/* "Tu siguiente paso": pasos accionables según el estado real del
            usuario. No se pinta si el usuario no tiene nada pendiente. */}
        <NextStepsCard locale={locale} />

        {/* Premium Upgrade Banner for Free Users */}
        {isFree && (
          <Card className="p-5 border-0 bg-gradient-to-r from-[#FFF9E6] to-[#FEF6D7] shadow-sm">
            <CardContent className="p-0 flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-[#FCEAA6] flex items-center justify-center shrink-0">
                <Crown className="w-5 h-5 text-[#8A6A1F]" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-[#1A1A1A]">
                  {locale === "en" ? "Unlock Unlimited Analyses" : "Desbloquea Análisis Ilimitados"}
                </p>
                <p className="text-xs text-[#666666]">
                  {locale === "en"
                    ? "Upgrade to Premium and get unlimited skin analyses, full history, and personalized routines."
                    : "Actualiza a Premium y obtén análisis ilimitados, historial completo y rutinas personalizadas."}
                </p>
              </div>
              <Button variant="primary" size="sm" className="shrink-0 gap-1.5 whitespace-nowrap" asChild>
                <Link href="/pricing">
                  <Crown className="w-3.5 h-3.5" />
                  {locale === "en" ? "Upgrade Now" : "Mejorar ahora"}
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Hero Module */}
        <Card className="p-6 md:p-8 border-0 shadow-[0_2px_16px_rgba(0,0,0,0.04)] relative overflow-hidden">
          <div className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-[#E2ECE0]/40" />
          <div className="absolute -bottom-10 -right-8 w-32 h-32 rounded-full bg-[#E2ECE0]/30" />
          <div className="absolute top-20 right-24 w-20 h-20 rounded-full bg-[#E2ECE0]/20" />
          <CardContent className="p-0 relative z-10">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
              <div className="max-w-xl">
                <p className="text-sm font-medium text-[#666666] mb-2">
                  {t("dashboard.greeting", locale).replace("{name}", session.user.name || t("common.user", locale))}
                </p>
                <h1 className="text-3xl md:text-4xl font-bold text-[#1A1A1A] mb-3 leading-tight">
                  {hasAnalyses
                    ? locale === "en"
                      ? "Your Skin Journey"
                      : "Tu Viaje de Piel"
                    : t("dashboard.heroTitle", locale)}
                </h1>
                <p className="text-[#666666] text-sm leading-relaxed mb-6 max-w-lg">
                  {hasAnalyses
                    ? locale === "en"
                      ? `You've completed ${analyses.length} analysis${analyses.length > 1 ? "es" : ""}. Keep tracking your progress!`
                      : `Completaste ${analyses.length} análisis${analyses.length > 1 ? "" : ""}. ¡Sigue tu evolución!`
                    : t("dashboard.heroDesc", locale)}
                </p>
                <div className="flex flex-wrap gap-3">
                  <Button className="gap-2" asChild>
                    <Link href="/analysis">
                      <Scan className="w-4 h-4" />
                      {hasAnalyses
                        ? t("dashboard.startAnalysis", locale)
                        : locale === "en"
                          ? "Start Your First Analysis"
                          : "Comienza tu primer análisis"}
                    </Link>
                  </Button>
                  {!hasAnalyses && (
                    <Button variant="secondary" className="gap-2" asChild>
                      <Link href="/products?category=principiantes">
                        <Sparkles className="w-4 h-4" />
                        {locale === "en" ? "Beginner's Guide" : "Guía para principiantes"}
                      </Link>
                    </Button>
                  )}
                  {hasAnalyses && (
                    <Button variant="secondary" className="gap-2" asChild>
                      <Link href="/dashboard/diary">
                        <Droplets className="w-4 h-4" />
                        {t("dashboard.seeHow", locale)}
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Grid Categories Block */}
        <div>
          <h2 className="text-base font-semibold text-[#1A1A1A] mb-4">{t("dashboard.whatToDo", locale)}</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                title: t("dashboard.card1Title", locale),
                desc: t("dashboard.card1Desc", locale),
                icon: Scan,
                href: "/analysis"
              },
              {
                title: t("dashboard.card2Title", locale),
                desc: t("dashboard.card2Desc", locale).replace("{n}", String(analyses.length)),
                icon: History,
                href: "/dashboard/history"
              },
              {
                title: t("dashboard.card3Title", locale),
                desc: t("dashboard.card3Desc", locale),
                icon: Droplets,
                href: "/dashboard/diary"
              },
              {
                title: t("dashboard.card4Title", locale),
                desc: t("dashboard.card4Desc", locale),
                icon: Beaker,
                href: "/ingredients-analyzer"
              }
            ].map((card) => (
              <Link key={card.href} href={card.href}>
                <Card className="p-5 hover:-translate-y-1 cursor-pointer border border-[#E8E8E8]/60">
                  <CardContent className="p-0">
                    <div className="w-12 h-12 rounded-2xl bg-[#E2ECE0] flex items-center justify-center mb-4">
                      <card.icon className="w-5 h-5 text-[#4F7A3A]" />
                    </div>
                    <h3 className="font-semibold text-sm text-[#1A1A1A] mb-1">{card.title}</h3>
                    <p className="text-xs text-[#666666]">{card.desc}</p>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        </div>

        {/* Two-column layout: Progress + Right widgets */}
        <div className="grid lg:grid-cols-3 gap-6">
          {/* Left: Progress Module */}
          <Card className="lg:col-span-2 p-6 border border-[#E8E8E8]/60">
            <CardContent className="p-0">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
                <div>
                  <h3 className="font-semibold text-sm text-[#1A1A1A] mb-1 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#4F7A3A]" />
                    {t("dashboard.yourProgress", locale)}
                  </h3>
                  <p className="text-xs text-[#666666]">{t("dashboard.progressDesc", locale)}</p>
                </div>
                {hasAnalyses && (
                  <div className="flex items-center gap-2 shrink-0">
                    <Button variant="outline" size="sm" className="gap-1" asChild>
                      <Link href="/dashboard/history" className="inline-flex">
                        {locale === "en" ? "See full evolution" : "Ver evolución completa"}
                        <ChevronRight className="w-3 h-3" />
                      </Link>
                    </Button>
                    <Button size="sm" className="gap-1" asChild>
                      <Link href="/analysis" className="inline-flex">
                        {locale === "en" ? "New analysis" : "Nuevo análisis"}
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </Button>
                  </div>
                )}
              </div>

              {/* Gráfico de evolución REAL: mismo componente y mismo endpoint
                  (GET /api/user/evolution) que usa /dashboard/history.
                  Sin datos suficientes o si la API falla se muestra un estado
                  vacío honesto con CTA: nunca cifras inventadas. */}
              {evolutionLoading ? (
                <div className="h-72 rounded-2xl bg-[#F8F9FA] animate-pulse" aria-hidden="true" />
              ) : evolution && evolution.totalAnalyses >= 2 && evolution.points.length >= 2 ? (
                <EvolutionChart data={evolution} />
              ) : (
                <div className="flex flex-col items-center gap-3 text-center py-4">
                  <p className="text-sm text-[#666666] max-w-sm">
                    {evolutionError
                      ? locale === "en"
                        ? "We could not load your evolution right now. Please try again."
                        : "No pudimos cargar tu evolución ahora mismo. Inténtalo de nuevo."
                      : evolution && evolution.totalAnalyses === 1
                        ? locale === "en"
                          ? "One analysis is not enough to show trends yet. Do another one to compare."
                          : "Con un solo análisis todavía no hay tendencias. Haz otro análisis para comparar."
                        : locale === "en"
                          ? "No analyses yet. Your evolution chart will appear here after your first analysis."
                          : "Aún no hay análisis. Aquí verás tu evolución después del primer análisis."}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {evolutionError && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1"
                        onClick={() => setEvolutionRetry((n) => n + 1)}
                      >
                        {locale === "en" ? "Try again" : "Reintentar"}
                      </Button>
                    )}
                    <Button size="sm" className="gap-1" asChild>
                      <Link href="/analysis" className="inline-flex">
                        {locale === "en" ? "Start my analysis" : "Empezar mi análisis"}
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </Button>
                  </div>
                </div>
              )}

              {usage && (
                <div className="mt-6 pt-4 border-t border-[#E8E8E8] flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs text-[#666666]">
                    <Shield className="w-3.5 h-3.5 text-[#4F7A3A]" />
                    {usage.isUnlimited
                      ? t("dashboard.unlimited", locale)
                      : t("dashboard.remainingMonthly", locale).replace("{n}", String(usage.monthlyRemaining))}
                  </div>
                  <Button variant="ghost" size="sm" className="text-xs gap-1" asChild>
                    <Link href="/dashboard/subscription">
                      {t("dashboard.viewPlan", locale)}
                      <ChevronRight className="w-3 h-3" />
                    </Link>
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Right: Widgets */}
          <div className="space-y-4">
            {/* Analysis Summary Widget */}
            <Card className="p-5 border border-[#E8E8E8]/60">
              <CardContent className="p-0">
                <h3 className="font-semibold text-sm text-[#1A1A1A] mb-3 flex items-center gap-2">
                  <Scan className="w-4 h-4 text-[#4F7A3A]" />
                  {t("dashboard.latestAnalysis", locale)}
                </h3>
                {hasAnalyses && latestAnalysis ? (
                  <div>
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-10 h-10 rounded-full bg-[#E2ECE0] flex items-center justify-center text-sm font-semibold text-[#4F7A3A] shrink-0">
                        {session.user.name?.charAt(0)?.toUpperCase() || "U"}
                      </div>
                      <div>
                        <p className="text-xs text-[#666666]">{formatDate(latestAnalysis.createdAt)}</p>
                        {latestAnalysis.skinType && (
                          <Badge variant="mint" className="text-[10px] mt-1">
                            {locale === "en" ? "Skin" : "Piel"} {latestAnalysis.skinType}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" className="text-xs gap-1 w-full justify-between" asChild>
                      <Link href={`/analysis/results/${latestAnalysis.id}`}>
                        {t("dashboard.viewResults", locale)}
                        <ChevronRight className="w-3 h-3" />
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <div>
                    <p className="text-xs text-[#666666] mb-3">{t("dashboard.noAnalysis", locale)}</p>
                    <Button size="sm" className="text-xs gap-1 w-full" asChild>
                      <Link href="/analysis">
                        <Scan className="w-3 h-3" />
                        {t("dashboard.startNow", locale)}
                      </Link>
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Reminders & Insights Widget */}
            <Card className="p-5 border border-[#E8E8E8]/60">
              <CardContent className="p-0">
                <h3 className="font-semibold text-sm text-[#1A1A1A] mb-3 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#4F7A3A]" />
                  {t("dashboard.reminders", locale)}
                </h3>
                <ul className="space-y-2 mb-4">
                  <li className="flex items-start gap-2 text-xs text-[#666666]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#88B078] mt-1.5 shrink-0" />
                    {t("dashboard.reminder1", locale)}
                  </li>
                  <li className="flex items-start gap-2 text-xs text-[#666666]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#88B078] mt-1.5 shrink-0" />
                    {t("dashboard.reminder2", locale)}
                  </li>
                  <li className="flex items-start gap-2 text-xs text-[#666666]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#88B078] mt-1.5 shrink-0" />
                    {t("dashboard.reminder3", locale)}
                  </li>
                </ul>
                <Button variant="ghost" size="sm" className="text-xs gap-1 w-full justify-between" asChild>
                  <Link href="/dashboard/diary">
                    {t("dashboard.viewRoutine", locale)}
                    <ChevronRight className="w-3 h-3" />
                  </Link>
                </Button>
              </CardContent>
            </Card>

            {/* Sunscreen Reminder */}
            <Card className="p-4 border-0 bg-[#FFF9E6]">
              <CardContent className="p-0 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FCEAA6] flex items-center justify-center shrink-0">
                  <Sun className="w-5 h-5 text-[#1A1A1A]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-[#1A1A1A]">{t("dashboard.sunProtection", locale)}</p>
                  <p className="text-xs text-[#666666]">{t("dashboard.spfReminder", locale)}</p>
                </div>
                <Button variant="ghost" size="sm" className="shrink-0 text-xs gap-1" asChild>
                  <Link href="/products?category=proteccion-solar">
                    {t("common.see", locale)}
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Recent Analyses */}
        {hasAnalyses && analyses.length > 1 && (
          <div>
            <h2 className="font-semibold text-base text-[#1A1A1A] mb-4">{t("dashboard.recentAnalyses", locale)}</h2>
            <div className="space-y-2">
              {analyses.slice(1, 4).map((a, i) => (
                <Link key={a.id} href={`/analysis/results/${a.id}`}>
                  <Card className="p-4 hover:-translate-y-0.5 transition-all duration-300 border border-[#E8E8E8]/60">
                    <CardContent className="p-0 flex items-center justify-between">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-[#E2ECE0] flex items-center justify-center shrink-0">
                          <Scan className="w-4 h-4 text-[#4F7A3A]" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#1A1A1A] truncate">
                            {t("dashboard.analysisLabel", locale).replace(
                              "{type}",
                              a.skinType ? `- ${a.skinType}` : `#${i + 2}`
                            )}
                          </p>
                          <p className="text-xs text-[#666666]">{formatDate(a.createdAt)}</p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#6B6B6B] shrink-0" />
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
