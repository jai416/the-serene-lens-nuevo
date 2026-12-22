"use client"

import Link from "next/link"
import dynamic from "next/dynamic"
import Image from "next/image"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import {
  Scan,
  Sparkles,
  Eye,
  Beaker,
  Trophy,
  CheckCircle2,
  Leaf,
  Shield,
  ArrowRight,
  History,
  Package,
  Timer,
  Star
} from "lucide-react"
import { SeasonalHero } from "@/components/seasonal-hero"
import { PLANS } from "@/lib/pricing"
import { planFeatures, planName } from "@/lib/locale/pricing-i18n"
import { t } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"
import { CardSkeleton } from "@/components/ui/skeleton"
import { jsonLdString } from "@/lib/json-ld"

const FAQSection = dynamic(() => import("@/components/faq-section").then((m) => ({ default: m.FAQSection })), {
  loading: () => <CardSkeleton />
})

const HOME_PLAN_IDS = ["FREE", "PREMIUM", "PRO_PLUS", "ESTHETICIAN"] as const
// La landing usa la MISMA definición de planes que /pricing (antes duplicaba los
// precios a mano y anunciaba "Pro $14.99" cuando Pro cuesta $9.99).
const homePlans = HOME_PLAN_IDS.map((id) => {
  const plan = PLANS.find((p) => p.id === id)
  if (!plan) return null
  return {
    id: plan.id,
    priceUSD: plan.priceUSD,
    popular: plan.popular
  }
}).filter((p): p is NonNullable<typeof p> => p !== null)

const ANNUAL_PLAN_IDS = ["PREMIUM_ANNUAL", "ESTHETICIAN_ANNUAL"] as const
const annualPlans = ANNUAL_PLAN_IDS.map((id) => PLANS.find((p) => p.id === id)).filter(
  (p): p is NonNullable<typeof p> => p !== null
)

const homeFeatures = ["feature1", "feature2", "feature3"] as const
const actionCards = [
  { icon: Scan, titleKey: "home.action1Title", descKey: "home.action1Desc", href: "/analysis" },
  { icon: History, titleKey: "home.action2Title", descKey: "home.action2Desc", href: "/dashboard/history" },
  { icon: Leaf, titleKey: "home.action3Title", descKey: "home.action3Desc", href: "/dashboard/history" },
  { icon: Beaker, titleKey: "home.action4Title", descKey: "home.action4Desc", href: "/products" }
] as const

const trustStats = [
  { icon: Timer, value: "<30s", labelKey: "home.stat.analysisTime" },
  { icon: Leaf, value: "50+", labelKey: "home.stat.guides" },
  { icon: Star, value: "6", labelKey: "home.stat.communities" },
  { icon: Trophy, value: "8", labelKey: "home.stat.badges" }
] as const

export default function HomePage() {
  const { locale } = useLocale()
  const T = (key: Parameters<typeof t>[0]) => t(key, locale)

  return (
    <div className="min-h-screen">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdString({
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "WebSite",
                name: "The Serene Lens",
                url: process.env.NEXT_PUBLIC_APP_URL || "",
                potentialAction: {
                  "@type": "SearchAction",
                  target: {
                    "@type": "EntryPoint",
                    urlTemplate: `${process.env.NEXT_PUBLIC_APP_URL || ""}/blog?q={search_term_string}`
                  },
                  "query-input": "required name=search_term_string"
                }
              },
              {
                "@type": "Organization",
                name: "The Serene Lens",
                url: process.env.NEXT_PUBLIC_APP_URL || "",
                logo: `${process.env.NEXT_PUBLIC_APP_URL || ""}/logo.webp`,
                description: T("footer.observation")
              }
            ]
          })
        }}
      />
      {/* ─── Hero ─── */}
      <section className="relative min-h-[90vh] flex items-center py-20 px-4 sm:px-8 overflow-hidden bg-gradient-to-b from-[#F8F9FA] via-[#F8F9FA] to-white">
        <div className="max-w-7xl mx-auto w-full">
          <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
            <div className="animate-fade-in-up max-w-xl">
              <SeasonalHero />
              <span className="inline-block bg-[#88B078] text-[#1A1A1A] px-4 py-1.5 rounded-full text-sm font-medium mb-4 shadow-md">
                <Sparkles className="w-3.5 h-3.5 mr-2 inline" />
                {T("home.heroBadge")}
              </span>

              <h1 className="font-serif text-4xl sm:text-5xl lg:text-6xl xl:text-7xl font-semibold leading-[1.08] mb-6 text-[#1A1A1A]">
                {T("home.heroTitleLine1")}
                <br />
                {T("home.heroTitleLine2")}
              </h1>

              <p className="text-base sm:text-lg text-[#666666] leading-relaxed mb-6 max-w-lg">
                {T("home.heroSubtitle")}
              </p>

              <div className="flex flex-col sm:flex-row gap-3">
                <Link href="/analysis">
                  <button className="inline-flex items-center justify-center text-base font-semibold transition-all bg-[#88B078] text-[#1A1A1A] px-8 py-6 rounded-full shadow-[0_4px_16px_rgba(136,176,120,0.25)] hover:shadow-[0_8px_24px_rgba(136,176,120,0.35)] hover:bg-[#6F9A5E]">
                    <Scan className="w-4 h-4 mr-2" />
                    {T("home.ctaStart")}
                  </button>
                </Link>
                <Link href="#how-it-works">
                  <button className="inline-flex items-center justify-center text-base font-semibold transition-all bg-white text-[#1A1A1A] px-8 py-6 rounded-full border-2 border-[#E8E8E8] hover:bg-[#F8F9FA]">
                    {T("home.ctaHowItWorks")}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </button>
                </Link>
              </div>

              <div className="flex flex-wrap gap-4 mt-6">
                <div className="flex items-center gap-1.5 text-xs text-[#666666]">
                  <Timer className="w-3.5 h-3.5 text-[#4F7A3A]" />
                  {T("home.trust.result")}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[#666666]">
                  <Shield className="w-3.5 h-3.5 text-[#4F7A3A]" />
                  {T("home.trust.privacy")}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[#666666]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#4F7A3A]" />
                  {T("home.trust.noCard")}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[#666666]">
                  <Star className="w-3.5 h-3.5 text-[#4F7A3A]" />
                  {T("home.trust.personalized")}
                </div>
              </div>
            </div>

            {/* ─── Right: resultado real del análisis ─── */}
            <div
              className="flex items-center justify-center animate-fade-in relative"
              style={{ animationDelay: "300ms" }}
            >
              <div className="relative w-full max-w-[420px]">
                <div
                  aria-hidden="true"
                  className="absolute -inset-6 rounded-[48px] bg-gradient-to-br from-[#E2ECE0] via-[#EDF3EA] to-[#FFF9E6] opacity-70 blur-2xl"
                />
                <div className="relative overflow-hidden rounded-[28px] shadow-[0_30px_60px_rgba(32,38,31,0.16)] ring-1 ring-black/5">
                  <Image
                    src="/images/hero-analisis.webp"
                    alt={T("home.heroImageAlt")}
                    width={1200}
                    height={1500}
                    priority
                    sizes="(max-width: 640px) 92vw, (max-width: 1024px) 45vw, 420px"
                    className="h-auto w-full"
                  />
                </div>
                <p className="mt-3 text-center text-xs text-[#6B6B6B]">{T("home.heroImageCaption")}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ─── How It Works ─── */}
      <section id="how-it-works" className="py-20 sm:py-28 px-4 sm:px-8 bg-[#F8F9FA]">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <Badge variant="secondary" className="mb-4 rounded-full px-4 py-1.5">
              {T("home.stepsBadge")}
            </Badge>
            <h2 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold mb-4 text-[#1A1A1A]">
              {T("home.stepsTitle")}
            </h2>
            <p className="text-[#666666]">{T("home.stepsSubtitle")}</p>
          </div>

          <div className="grid sm:grid-cols-3 gap-6 lg:gap-8">
            {[
              { n: 1, Icon: Eye },
              { n: 2, Icon: Beaker },
              { n: 3, Icon: Trophy }
            ].map(({ n, Icon }, i) => (
              <Card
                key={n}
                className="p-8 text-center animate-fade-in-up"
                style={{ animationDelay: `${i * 150}ms` }}
              >
                <CardContent className="p-0">
                  <div className="w-14 h-14 rounded-2xl bg-[#1A1A1A] flex items-center justify-center mx-auto mb-5">
                    <Icon className="w-6 h-6 text-white" />
                  </div>
                  <h3 className="font-serif text-xl font-semibold mb-3 text-[#1A1A1A]">
                    {T(`home.step${n}Title` as Parameters<typeof t>[0])}
                  </h3>
                  <p className="text-sm text-[#666666] leading-relaxed">
                    {T(`home.step${n}Desc` as Parameters<typeof t>[0])}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Prueba social / Confianza ─── */}
      <section className="py-16 px-4 sm:px-8 bg-white border-y border-[#E8E8E8]/60">
        <div className="max-w-5xl mx-auto">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 text-center">
            {trustStats.map((stat, i) => (
              <div key={stat.labelKey} className="animate-fade-in-up" style={{ animationDelay: `${i * 100}ms` }}>
                <div className="w-11 h-11 rounded-xl bg-[#E2ECE0] flex items-center justify-center mx-auto mb-3">
                  <stat.icon className="w-5 h-5 text-[#4F7A3A]" />
                </div>
                <p className="font-serif text-2xl sm:text-3xl font-semibold text-[#1A1A1A] mb-1">{stat.value}</p>
                <p className="text-xs sm:text-sm text-[#666666]">{T(stat.labelKey)}</p>
              </div>
            ))}
          </div>
          <p className="text-center text-xs text-[#6B6B6B] mt-10 max-w-lg mx-auto">{T("home.socialNote")}</p>
        </div>
      </section>

      {/* ─── Features ─── */}
      <section className="py-20 sm:py-28 px-4 sm:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <Badge variant="secondary" className="mb-4 rounded-full px-4 py-1.5">
              <Leaf className="w-3.5 h-3.5 mr-2" />
              {T("home.transparencyBadge")}
            </Badge>
            <h2 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold mb-4 text-[#1A1A1A]">
              {T("home.noNonsenseTitle")}
            </h2>
            <p className="text-[#666666]">{T("home.noNonsenseSubtitle")}</p>
          </div>

          <div className="grid sm:grid-cols-3 gap-6">
            {[
              { f: "feature1", Icon: Scan },
              { f: "feature2", Icon: Leaf },
              { f: "feature3", Icon: Shield }
            ].map(({ f, Icon }, i) => (
              <Card
                key={f}
                className="p-6 animate-fade-in-up"
                style={{ animationDelay: `${i * 100}ms` }}
              >
                <CardContent className="p-0">
                  <div className="w-12 h-12 rounded-xl bg-[#1A1A1A] flex items-center justify-center mb-4">
                    <Icon className="w-5 h-5 text-white" />
                  </div>
                  <h3 className="font-serif text-lg font-semibold mb-2 text-[#1A1A1A]">
                    {T(`home.${f}Title` as Parameters<typeof t>[0])}
                  </h3>
                  <p className="text-sm text-[#666666]">{T(`home.${f}Desc` as Parameters<typeof t>[0])}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Action Cards ─── */}
      <section className="px-4 sm:px-8 pb-6">
        <div className="max-w-7xl mx-auto">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {actionCards.map((card, i) => (
              <Link key={card.titleKey} href={card.href}>
                <Card
                  className="p-5 transition-all duration-300 hover:shadow-[0_8px_24px_rgba(61,50,41,0.1)] hover:-translate-y-1 cursor-pointer animate-fade-in-up h-full border-t-4 border-t-[#1A1A1A]"
                  style={{ animationDelay: `${i * 100}ms` }}
                >
                  <CardContent className="p-0">
                    <div className="w-10 h-10 rounded-xl bg-[#88B078] flex items-center justify-center mb-4">
                      <card.icon className="w-5 h-5 text-[#1A1A1A]" />
                    </div>
                    <h3 className="font-serif text-base font-semibold text-[#1A1A1A] mb-1">{T(card.titleKey)}</h3>
                    <p className="text-xs text-[#666666] leading-relaxed">{T(card.descKey)}</p>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Pricing Preview ─── */}
      <section className="py-20 sm:py-28 px-4 sm:px-8 bg-[#F8F9FA]">
        <div className="max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <h2 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold mb-4 text-[#1A1A1A]">
              {T("home.pricingTitle")}
            </h2>
            <p className="text-[#666666]">{T("home.pricingSubtitle")}</p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {homePlans.map((p, i) => {
              const planNameText = planName(p.id, locale)
              const badgeKey =
                p.id === "FREE"
                  ? "home.badge.free"
                  : p.popular
                    ? "home.badge.popular"
                    : p.id === "PRO_PLUS"
                      ? "home.badge.recommended"
                      : "home.badge.professional"
              return (
                <Card
                  key={p.id}
                  className={`p-8 flex flex-col transition-all duration-300 animate-fade-in-up ${
                    p.popular ? "sm:scale-[1.04] z-10 ring-2 ring-[#1A1A1A]" : ""
                  }`}
                  style={{ animationDelay: `${i * 100}ms` }}
                >
                  <CardContent className="p-0 flex flex-col h-full">
                    <div className="mb-4">
                      <Badge
                        variant={p.popular ? "mint" : "outline"}
                        className={`rounded-full ${p.popular ? "px-4 py-1 text-xs font-bold" : "px-3 py-1 text-xs"}`}
                      >
                        {T(badgeKey as Parameters<typeof t>[0])}
                      </Badge>
                    </div>

                    <div className="text-center mb-6">
                      <p className="text-lg font-semibold mb-1 text-[#1A1A1A]">{planNameText}</p>
                      <div className="flex items-baseline justify-center gap-1">
                        <span className={`font-bold text-[#1A1A1A] ${p.popular ? "text-3xl" : "text-2xl"}`}>
                          {p.priceUSD === 0 ? "$0" : `$${p.priceUSD.toFixed(2)}`}
                        </span>
                        {p.priceUSD !== 0 && (
                          <span className="text-sm text-[#666666]">
                            /{t(p.id.endsWith("_ANNUAL") ? "pricing.period.year" : "pricing.period.month", locale)}
                          </span>
                        )}
                      </div>
                    </div>

                    <ul className="space-y-2.5 mb-6 flex-1">
                      {planFeatures(
                        PLANS.find((pl) => pl.id === p.id) || { id: p.id, priceUSD: p.priceUSD },
                        locale
                      ).map((f) => (
                        <li key={f} className="flex items-start gap-2.5 text-sm text-[#666666]">
                          <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-[#1A1A1A]" />
                          {f}
                        </li>
                      ))}
                    </ul>

                    <Button variant={p.popular ? "primary" : "secondary"} className="w-full py-5 h-auto" asChild>
                      <Link href="/pricing" className="w-full mt-auto">
                        {p.popular
                          ? T("home.cta.startWith").replace("{plan}", planNameText)
                          : p.id === "FREE"
                            ? T("home.cta.startFree")
                            : T("home.cta.choose").replace("{plan}", planNameText)}
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              )
            })}
            <p className="col-span-full text-center text-xs text-[#666666] mt-4">
              {T("home.annualNote").replace(
                "{plans}",
                annualPlans.map((p) => `${planName(p.id, locale)} $${p.priceUSD.toFixed(2)}${T("home.perYear")}`).join(
                  locale === "en" ? " and " : " y "
                )
              )}
            </p>
          </div>
        </div>
      </section>

      <FAQSection />

      {/* ─── Recursos SEO: páginas que existen para búsqueda pero no estaban enlazadas ─── */}
      <section className="pb-12 px-4">
        <div className="max-w-5xl mx-auto">
          <h2 className="text-center text-sm font-semibold text-[#666666] uppercase tracking-wide mb-5">
            {T("home.resourcesTitle")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { href: "/analizar-piel-gratis", labelKey: "home.resource.freeAnalysis" },
              { href: "/analisis-de-piel-con-ia", labelKey: "home.resource.aiAnalysis" },
              { href: "/test-tipo-de-piel", labelKey: "home.resource.skinTypeTest" },
              { href: "/como-saber-mi-tipo-de-piel", labelKey: "home.resource.findSkinType" },
              { href: "/rutina-skincare-personalizada", labelKey: "home.resource.customRoutine" }
            ].map((r) => (
              <Link
                key={r.href}
                href={r.href}
                className="block text-center text-xs sm:text-sm text-[#666666] hover:text-[#4F7A3A] border border-[#E8E8E8] rounded-xl px-3 py-3 transition-colors hover:border-[#88B078]/40"
              >
                {T(r.labelKey as Parameters<typeof t>[0])}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Disclaimer ─── */}
      <section className="pb-20 text-center px-4">
        <p className="text-xs text-[#6B6B6B] max-w-lg mx-auto leading-relaxed">{T("home.disclaimer")}</p>
      </section>

      <footer className="border-t border-[#E8E8E8] py-6 px-4">
        <div className="max-w-5xl mx-auto flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-[#666666]">
          <Link href="/privacy">{T("home.footer.privacy")}</Link>
          <Link href="/terms">{T("home.footer.terms")}</Link>
          <Link href="/payment-policy">{T("home.footer.payments")}</Link>
          <Link href="/security">{T("home.footer.security")}</Link>
          <Link href="/contact">{T("home.footer.contact")}</Link>
          <Link href="/about">{T("home.footer.about")}</Link>
        </div>
      </footer>
    </div>
  )
}
