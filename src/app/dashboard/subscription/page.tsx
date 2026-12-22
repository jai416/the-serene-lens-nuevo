"use client"

import { useSession } from "next-auth/react"
import { redirect, usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { CreditCard, CheckCircle2, XCircle, Clock, ShoppingBag, BarChart3, Loader2, WalletCards } from "lucide-react"
import { getPlanLabel, formatPrice, formatDate } from "@/lib/utils"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { apiFetch } from "@/lib/csrf-client"
import { CardSkeleton } from "@/components/ui/skeleton"
import { useLocale } from "@/lib/locale/locale-context"
import { t } from "@/lib/locale/translations"
import { hasProPlusAccess, getPlan, annualSavingsPercent } from "@/lib/pricing"
import { errMessage } from "@/lib/api-response"

interface Payment {
  id: string
  plan: string
  amount: number
  currency: string
  status: string
  provider: string
  createdAt: string
  confirmedAt: string | null
}

interface Usage {
  plan: string
  isUnlimited: boolean
  monthlyLimit: number
  monthlyUsed: number
  monthlyRemaining: number
  packTotal: number
  packRemaining: number
  totalRemaining: number | null
}

interface Pack {
  id: string
  packType: string
  analyses: number
  status: string
  createdAt: string
}

export default function SubscriptionPage() {
  const { locale } = useLocale()
  const pathname = usePathname()
  const router = useRouter()
  const { data: session, status, update } = useSession()
  const [payments, setPayments] = useState<Payment[]>([])
  const [usage, setUsage] = useState<Usage | null>(null)
  const [packs, setPacks] = useState<Pack[]>([])
  const [subscription, setSubscription] = useState<{
    currentPeriodEnd: string
    provider: string
    status?: string
  } | null>(null)
  const [loadingPayment, setLoadingPayment] = useState<string | null>(null)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const handleSubscribe = async (planId: string) => {
    setLoadingPayment(`paypal-${planId}`)
    try {
      const res = await apiFetch("/api/payments/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planId, provider: "paypal" })
      })
      const data = await res.json()
      const payload = data?.data || data
      if (payload?.url) window.location.href = payload.url
      else toast.error(t("subscription.errorNoUrl", locale))
    } catch {
      toast.error(t("subscription.errorPayment", locale))
    } finally {
      setLoadingPayment(null)
    }
  }

  const handleTransfer = async (planId: string) => {
    setLoadingPayment(`transfer-${planId}`)
    try {
      // Fuente única de precios: getPlan() (antes había un mapa hardcodeado
      // que quedó desfasado cuando cambió PRO_PLUS_ANNUAL).
      const amount = getPlan(planId)?.priceUSD ?? 0
      const res = await apiFetch("/api/payments/create-transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planId, amount })
      })
      const data = await res.json()
      const payload = data?.data || data
      if (payload?.account) {
        toast.success(t("subscription.transferCreated", locale))
        router.push("/pricing")
      } else {
        toast.error(errMessage(payload, t("subscription.errorTransfer", locale)))
      }
    } catch {
      toast.error(t("subscription.errorTransfer", locale))
    } finally {
      setLoadingPayment(null)
    }
  }

  const handleCancel = async () => {
    setCancelling(true)
    try {
      const res = await apiFetch("/api/user/subscription/cancel", { method: "POST" })
      const data = await res.json()
      const payload = data?.data || data
      if (!res.ok) {
        throw new Error(errMessage(payload, t("subscription.cancelError", locale)))
      }
      setShowCancelConfirm(false)
      toast.success(t("subscription.cancelSuccess", locale))
      // Refrescamos para mostrar el nuevo estado (cancelada + acceso hasta X).
      const fresh = await fetch("/api/user/subscription").then((r) => (r.ok ? r.json() : null))
      setSubscription(fresh?.data?.subscription || fresh?.subscription || null)
      if (session) update({ user: { ...session.user } })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("subscription.cancelError", locale))
    } finally {
      setCancelling(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    if (session) {
      fetch("/api/user/payments", { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { payments: [] }))
        .then((data) => setPayments(data?.data?.payments || data.payments || []))
        .catch(() => toast.error(t("subscription.errorLoadingPayments", locale)))

      fetch("/api/user/usage", { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { usage: null }))
        .then((data) => setUsage(data?.data?.usage || data.usage))
        .catch(() => {})

      fetch("/api/user/subscription", { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { subscription: null }))
        .then((data) => setSubscription(data?.data?.subscription || data.subscription))
        .catch(() => {})
    }
    return () => controller.abort()
  }, [session])

  if (status === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <CardSkeleton />
      </div>
    )
  }

  if (!session) redirect("/login?callbackUrl=" + encodeURIComponent(pathname))

  const plan = session.user.plan || "FREE"
  const isPaid = plan !== "FREE"

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <div className="mb-8">
          <Badge variant="mint" className="mb-4 rounded-full px-4 py-1.5 border-0">
            <CreditCard className="w-3.5 h-3.5 mr-2" />
            {t("subscription.title", locale)}
          </Badge>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#1A1A1A]">
            {t("subscription.title", locale)}
          </h1>
        </div>

        {/* Trial banner */}
        {session.user.trialEndsAt && (
          <div className="mb-6 p-4 rounded-2xl bg-gradient-to-r from-[#FFF9E6] to-[#FFF3CC] border border-[#FCEAA6]">
            <p className="text-sm text-[#1A1A1A] font-medium text-center">
              {t("subscription.trialActive", locale).replace(
                "{date}",
                new Date(session.user.trialEndsAt).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", {
                  day: "numeric",
                  month: "long",
                  year: "numeric"
                })
              )}
              {new Date(session.user.trialEndsAt) < new Date() && (
                <span className="block mt-1 text-[#D97706]">{t("subscription.trialExpired", locale)}</span>
              )}
            </p>
          </div>
        )}

        {/* Current Plan */}
        <Card className={`p-6 mb-6 ${isPaid ? "ring-1 ring-[#88B078]" : ""}`}>
          <CardContent className="p-0">
            <div className="flex items-center justify-between mb-4">
              <div>
                <p className="text-sm text-[#666666]">{t("subscription.currentPlan", locale)}</p>
                <h2 className="font-serif text-2xl font-semibold text-[#1A1A1A]">{getPlanLabel(plan)}</h2>
                {subscription?.currentPeriodEnd && (
                  <p className="text-xs text-[#666666] mt-1">
                    {t("subscription.expiresOn", locale).replace(
                      "{date}",
                      new Date(subscription.currentPeriodEnd).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", {
                        day: "numeric",
                        month: "long",
                        year: "numeric"
                      })
                    )}
                    {subscription.provider === "transfer"
                      ? " · Transfermóvil"
                      : subscription.provider === "qvapay"
                        ? " · QvaPay"
                        : " · PayPal"}
                  </p>
                )}
              </div>
              <Badge className={isPaid ? "bg-[#88B078] text-[#1A1A1A]" : "bg-[#E2ECE0] text-[#666666]"}>
                {isPaid ? t("subscription.active", locale) : t("subscription.free", locale)}
              </Badge>
            </div>

            {/* Suscripción cancelada: el acceso sigue hasta el final del período pagado */}
            {isPaid && subscription?.status === "cancelled" && (
              <div className="mt-4 p-4 rounded-xl bg-[#FFF9E6] border border-[#FCEAA6]">
                <p className="text-sm font-medium text-[#1A1A1A] mb-1">{t("subscription.cancelled", locale)}</p>
                {subscription.currentPeriodEnd && (
                  <p className="text-xs text-[#666666]">
                    {t("subscription.accessUntil", locale)}{" "}
                    {new Date(subscription.currentPeriodEnd).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", {
                      day: "numeric",
                      month: "long",
                      year: "numeric"
                    })}
                  </p>
                )}
                <p className="text-xs text-[#666666] mt-1">{t("subscription.noRefund", locale)}</p>
              </div>
            )}

            {hasProPlusAccess(plan) && (
              <div className="mt-4 p-4 rounded-xl bg-[#88B078]/10 border border-[#88B078]">
                <p className="text-sm font-medium text-[#1A1A1A] mb-2">{t("subscription.proPlusTitle", locale)}</p>
                <ul className="space-y-1 text-xs text-[#666666]">
                  <li>• {t("subscription.proPlusFeature1", locale)}</li>
                  <li>• {t("subscription.proPlusFeature2", locale)}</li>
                  <li>• {t("subscription.proPlusFeature3", locale)}</li>
                  <li>• {t("subscription.proPlusFeature4", locale)}</li>
                </ul>
              </div>
            )}
            {!isPaid && (
              <div className="mt-4 space-y-3">
                <p className="text-sm font-medium text-[#1A1A1A]">{t("plan.upgrade", locale)}</p>

                {/* Monthly */}
                <div className="p-3 rounded-xl border border-[#E8E8E8]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-[#1A1A1A]">{t("subscription.premiumMonthly", locale)}</span>
                    <span className="text-sm text-[#1A1A1A] font-semibold">
                      ${(getPlan("PREMIUM")?.priceUSD ?? 0).toFixed(2)}/{t("subscription.perMonth", locale)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => handleSubscribe("PREMIUM")}
                      disabled={!!loadingPayment}
                      variant="primary"
                      className="flex-1 py-2 text-xs"
                    >
                      {loadingPayment === "paypal-PREMIUM" ? (
                        <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                      ) : (
                        <WalletCards className="w-3 h-3 mr-1" />
                      )}
                      PayPal
                    </Button>
                    <Button
                      onClick={() => handleTransfer("PREMIUM")}
                      disabled={!!loadingPayment}
                      variant="outline"
                      className="flex-1 py-2 text-xs"
                    >
                      {loadingPayment === "transfer-PREMIUM" ? (
                        <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                      ) : (
                        <CreditCard className="w-3 h-3 mr-1" />
                      )}
                      Transfermóvil
                    </Button>
                  </div>
                </div>

                {/* Annual */}
                <div className="p-3 rounded-xl border border-[#88B078] bg-[#E2ECE0]/30">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <span className="text-sm font-medium text-[#1A1A1A]">{t("subscription.premiumAnnual", locale)}</span>
                      {(() => {
                        const annualDef = getPlan("PREMIUM_ANNUAL")
                        const pct = annualDef ? annualSavingsPercent(annualDef) : 0
                        return pct > 0 ? (
                          <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#88B078] text-[#1A1A1A]">
                            {t("subscription.save", locale).replace("{percent}", String(pct))}
                          </span>
                        ) : null
                      })()}
                    </div>
                    <div className="text-right">
                      <span className="text-sm text-[#1A1A1A] font-semibold">
                        ${(getPlan("PREMIUM_ANNUAL")?.priceUSD ?? 0).toFixed(2)}/{t("subscription.perYear", locale)}
                      </span>
                      <p className="text-[10px] text-[#666666]">
                        {t("subscription.monthlyEquivalent", locale).replace(
                          "{price}",
                          `$${(getPlan("PREMIUM_ANNUAL")?.monthlyPrice ?? 0).toFixed(2)}`
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => handleSubscribe("PREMIUM_ANNUAL")}
                      disabled={!!loadingPayment}
                      variant="primary"
                      className="flex-1 py-2 text-xs"
                    >
                      {loadingPayment === "paypal-PREMIUM_ANNUAL" ? (
                        <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                      ) : (
                        <WalletCards className="w-3 h-3 mr-1" />
                      )}
                      PayPal
                    </Button>
                    <Button
                      onClick={() => handleTransfer("PREMIUM_ANNUAL")}
                      disabled={!!loadingPayment}
                      variant="outline"
                      className="flex-1 py-2 text-xs"
                    >
                      {loadingPayment === "transfer-PREMIUM_ANNUAL" ? (
                        <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                      ) : (
                        <CreditCard className="w-3 h-3 mr-1" />
                      )}
                      Transfermóvil
                    </Button>
                  </div>
                </div>

                <Link href="/pricing" className="block text-center text-xs text-[#666666] hover:text-[#1A1A1A]">
                  {t("subscription.viewAllPlans", locale)}
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Cancelar suscripción */}
        {isPaid && subscription?.status !== "cancelled" && (
          <Card className="p-6 mb-6 border-[#E8E8E8]">
            <CardContent className="p-0">
              {!showCancelConfirm ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium text-[#1A1A1A]">{t("subscription.cancel", locale)}</h3>
                    <p className="text-xs text-[#666666] mt-1">{t("subscription.cancelBody", locale)}</p>
                  </div>
                  <Button variant="outline" onClick={() => setShowCancelConfirm(true)}>
                    {t("subscription.cancel", locale)}
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-medium text-[#1A1A1A]">{t("subscription.cancelTitle", locale)}</h3>
                    <p className="text-xs text-[#666666] mt-1">{t("subscription.cancelBody", locale)}</p>
                    {subscription?.currentPeriodEnd && (
                      <p className="text-xs text-[#1A1A1A] mt-1">
                        {t("subscription.accessUntil", locale)}{" "}
                        {new Date(subscription.currentPeriodEnd).toLocaleDateString(
                          locale === "en" ? "en-US" : "es-ES",
                          { day: "numeric", month: "long", year: "numeric" }
                        )}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="destructive" onClick={handleCancel} disabled={cancelling}>
                      {cancelling ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
                      {t("subscription.cancelConfirm", locale)}
                    </Button>
                    <Button variant="ghost" onClick={() => setShowCancelConfirm(false)} disabled={cancelling}>
                      {t("subscription.cancelKeep", locale)}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Usage */}
        {usage && (
          <Card className="p-6 mb-6">
            <CardContent className="p-0">
              <h3 className="font-medium text-sm mb-4 flex items-center gap-2 text-[#1A1A1A]">
                <BarChart3 className="w-4 h-4 text-[#1A1A1A]" />
                {t("subscription.analysesAvailable", locale)}
              </h3>
              <div className="space-y-3">
                {!usage.isUnlimited && (
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-[#666666]">Plan {getPlanLabel(usage.plan)}</span>
                      <span className="font-medium text-[#1A1A1A]">
                        {usage.monthlyUsed} / {usage.monthlyLimit}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#E2ECE0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#88B078] transition-all"
                        style={{ width: `${Math.min(100, (usage.monthlyUsed / usage.monthlyLimit) * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
                {usage.packTotal > 0 && (
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-[#666666]">{t("subscription.packs", locale)}</span>
                      <span className="font-medium text-[#1A1A1A]">
                        {usage.packTotal - usage.packRemaining} / {usage.packTotal}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#E2ECE0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#FFF9E6] transition-all"
                        style={{
                          width: `${Math.min(100, ((usage.packTotal - usage.packRemaining) / usage.packTotal) * 100)}%`
                        }}
                      />
                    </div>
                  </div>
                )}
                {usage.isUnlimited ? (
                  <p className="text-sm text-[#1A1A1A] flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" /> {t("dashboard.unlimited", locale)}
                  </p>
                ) : (
                  <p className="text-sm text-[#666666]">
                    {usage.totalRemaining === Infinity
                      ? t("dashboard.unlimited", locale)
                      : `${usage.totalRemaining} ${t("subscription.analysesRemaining", locale)}`}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Packs purchased */}
        {isPaid && (
          <Link href="/pricing?tab=packs">
            <Card className="transition-all duration-200 cursor-pointer hover:ring-1 hover:ring-[#88B078]">
              <CardContent className="p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <ShoppingBag className="w-5 h-5 text-[#1A1A1A]" />
                  <div>
                    <p className="text-sm font-medium text-[#1A1A1A]">{t("subscription.buyMore", locale)}</p>
                    <p className="text-xs text-[#666666]">{t("subscription.additionalPacks", locale)}</p>
                  </div>
                </div>
                <CreditCard className="w-4 h-4 text-[#6B6B6B]" />
              </CardContent>
            </Card>
          </Link>
        )}

        {/* Payment History */}
        {payments.length > 0 && (
          <div>
            <h2 className="font-serif text-xl font-semibold mb-4 text-[#1A1A1A]">
              {t("subscription.paymentHistory", locale)}
            </h2>
            <div className="space-y-2">
              {payments.map((p) => (
                <Card key={p.id}>
                  <CardContent className="p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {p.status === "completed" ? (
                        <CheckCircle2 className="w-5 h-5 text-[#1A1A1A]" />
                      ) : p.status === "pending" ? (
                        <Clock className="w-5 h-5 text-[#666666]" />
                      ) : (
                        <XCircle className="w-5 h-5 text-[#E07070]" />
                      )}
                      <div>
                        <p className="text-sm font-medium text-[#1A1A1A]">
                          {getPlanLabel(p.plan)} - {formatPrice(p.amount, p.currency)}
                        </p>
                        <p className="text-xs text-[#666666]">{formatDate(p.createdAt)} · PayPal</p>
                      </div>
                    </div>
                    <Badge
                      variant={p.status === "completed" ? "success" : p.status === "pending" ? "secondary" : "outline"}
                      className="text-xs"
                    >
                      {p.status === "completed"
                        ? t("subscription.paid", locale)
                        : p.status === "pending"
                          ? t("subscription.pending", locale)
                          : p.status}
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {payments.length === 0 && !isPaid && (
          <Card>
            <CardContent className="p-8 text-center">
              <div className="w-14 h-14 rounded-2xl bg-[#E2ECE0] flex items-center justify-center mx-auto mb-4">
                <CreditCard className="w-6 h-6 text-[#666666]" />
              </div>
              <p className="text-[#666666] mb-4">{t("subscription.noPayments", locale)}</p>
              <Button variant="primary" asChild>
                <Link href="/pricing">{t("subscription.viewPricing", locale)}</Link>
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
