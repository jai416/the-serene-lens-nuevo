"use client"

import { useState, useEffect, useRef } from "react"
import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import {
  CheckCircle2,
  CreditCard,
  Lock,
  Zap,
  DollarSign,
  Coins,
  WalletCards,
  Loader2,
  AlertCircle,
  ShoppingBag,
  Repeat
} from "lucide-react"
import { Dialog, DialogContent, DialogTitle, DialogHeader, DialogFooter } from "@/components/ui/dialog"
import { PLANS, PACKS, CUP_RATE, annualSavingsPercent } from "@/lib/pricing"
import { getPlan, getPack } from "@/lib/pricing"
import { priceForMethod } from "@/lib/pricing-fx"
import { toast } from "sonner"
import { apiFetch } from "@/lib/csrf-client"
import { errMessage } from "@/lib/api-response"
import { t } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"
import { planFeatures, packFeatures, packName, planName, planPeriodSuffix } from "@/lib/locale/pricing-i18n"

type Tab = "subscriptions" | "packs"
type PayProvider = "paypal" | "qvapay" | "tropipay"

interface TransferData {
  referenceCode: string
  reference?: string
  account?: string
  accountNumber?: string
  holder?: string
  amount: number
}

export default function PricingPage() {
  const { data: session } = useSession()
  const router = useRouter()
  const { locale } = useLocale()
  const T = (key: Parameters<typeof t>[0]) => t(key, locale)
  // FASE A/B — canales de cobro por flag de entorno (deshabilitados por
  // defecto; NEXT_PUBLIC se embebe en el bundle durante el build).
  const paypalEnabled = process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED === "true"
  const qvapayEnabled = process.env.NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED === "true"
  // Pago con tarjeta (TropiPay): aparece sólo cuando el operador pone las
  // credenciales (NEXT_PUBLIC_TROPIPAY_ENABLED=true en Render).
  const tropipayEnabled = process.env.NEXT_PUBLIC_TROPIPAY_ENABLED === "true"

  /** Precio en EUR (TropiPay) para mostrarlo junto al de USD. */
  const eurPrice = (id: string): string | null => {
    if (!tropipayEnabled) return null
    const price = priceForMethod(id, "eur")
    return price ? price.label : null
  }
  const [tab, setTab] = useState<Tab>("subscriptions")
  const [loading, setLoading] = useState<string | null>(null)
  const [loadingElapsed, setLoadingElapsed] = useState(0)
  const [error, setError] = useState("")
  const [selectedTransfer, setSelectedTransfer] = useState<TransferData | null>(null)
  const [giftModal, setGiftModal] = useState<{ packId: string; email: string; sending: boolean } | null>(null)
  const [confirmPurchase, setConfirmPurchase] = useState<{
    id: string
    type: "plan" | "pack"
    provider: PayProvider
  } | null>(null)
  const loadingStartRef = useRef(0)

  useEffect(() => {
    if (!loading) {
      setLoadingElapsed(0)
      return
    }
    loadingStartRef.current = Date.now()
    const interval = setInterval(() => {
      setLoadingElapsed(Date.now() - loadingStartRef.current)
    }, 1000)
    return () => clearInterval(interval)
  }, [loading])

  function getPaymentLoadingText(): string {
    if (loadingElapsed < 8000) return T("pricing.connecting")
    if (loadingElapsed < 20000) return T("pricing.connectingSlow")
    return T("pricing.connectingStill")
  }

  const handleSubscribe = async (planId: string, provider: PayProvider = "paypal") => {
    if (!session) {
      router.push("/login?callbackUrl=/pricing")
      return
    }

    setConfirmPurchase({ id: planId, type: "plan", provider })
  }

  const executeSubscribe = async (planId: string, provider: PayProvider = "paypal") => {
    setConfirmPurchase(null)
    setLoading(`${planId}-${provider}`)
    setError("")

    try {
      const endpoint =
        provider === "qvapay"
          ? "/api/payments/create-qvapay"
          : provider === "tropipay"
            ? "/api/payments/tropipay/create"
            : "/api/payments/create"
      const res = await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(provider === "paypal" ? { plan: planId, provider: "paypal" } : { plan: planId })
      })

      const data = await res.json()
      const payload = data?.data || data

      if (!res.ok) {
        throw new Error(data.error?.message || payload?.error || T("pricing.errorCreate"))
      }

      if (payload?.url) {
        window.location.assign(payload.url)
      } else {
        throw new Error(T("pricing.noPaymentUrl"))
      }
    } catch (e: unknown) {
      const msg = (e as Error).message || T("pricing.errorProcess")
      setError(msg)
      toast.error(msg)
    } finally {
      setLoading(null)
    }
  }

  const handleBuyPack = async (packId: string, provider: PayProvider = "paypal") => {
    if (!session) {
      router.push("/login?callbackUrl=/pricing")
      return
    }

    setConfirmPurchase({ id: packId, type: "pack", provider })
  }

  const executeBuyPack = async (packId: string, provider: PayProvider = "paypal") => {
    setConfirmPurchase(null)
    setLoading(`${packId}-${provider}`)
    setError("")

    try {
      const endpoint = provider === "qvapay" ? "/api/payments/create-qvapay" : "/api/payments/create-pack"
      const res = await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(provider === "qvapay" ? { plan: packId } : { packType: packId, provider: "paypal" })
      })

      const data = await res.json()
      const payload = data?.data || data

      if (!res.ok) {
        throw new Error(data.error?.message || payload?.error || T("pricing.errorCreate"))
      }

      if (payload?.url) {
        window.location.assign(payload.url)
      } else {
        throw new Error(T("pricing.noPaymentUrl"))
      }
    } catch (e: unknown) {
      const msg = (e as Error).message || T("pricing.errorProcess")
      setError(msg)
      toast.error(msg)
    } finally {
      setLoading(null)
    }
  }

  const handleTransfer = async (id: string, amount: number) => {
    if (!session) {
      router.push("/login?callbackUrl=/pricing")
      return
    }

    setLoading(`${id}-transfer`)
    setError("")

    try {
      const res = await apiFetch("/api/payments/create-transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: id, amount })
      })

      const data = await res.json()
      const payload = data?.data || data

      if (!res.ok) {
        throw new Error(data.error?.message || payload?.error || T("pricing.errorTransfer"))
      }

      setSelectedTransfer(payload)
    } catch (e: unknown) {
      const msg = (e as Error).message || T("pricing.errorTransfer")
      setError(msg)
      toast.error(msg)
    } finally {
      setLoading(null)
    }
  }

  const isLoadingPlan = (id: string) =>
    loading === `${id}-paypal` ||
    loading === `${id}-qvapay` ||
    loading === `${id}-tropipay` ||
    loading === `${id}-transfer`

  const handleGiftPack = (packId: string) => {
    if (!session) {
      router.push("/login?callbackUrl=/pricing")
      return
    }
    setGiftModal({ packId, email: "", sending: false })
  }

  const submitGift = async () => {
    if (!giftModal?.email || !giftModal.packId) return
    setGiftModal({ ...giftModal, sending: true })
    setError("")
    try {
      const res = await apiFetch("/api/payments/gift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packType: giftModal.packId, recipientEmail: giftModal.email })
      })
      const data = await res.json()
      const payload = data?.data || data
      if (!res.ok) throw new Error(errMessage(payload, T("pricing.errorGift")))
      if (payload.url) {
        // Regalo de pago: el código se entrega tras confirmar el cobro en PayPal
        toast.success(T("pricing.giftPaypalRedirect"))
        window.location.assign(payload.url)
        return
      }
      // Fallback (sin URL de pago): el código se muestra directamente
      toast.success(T("pricing.giftCreated").replace("{code}", payload.giftCode || ""))
      setGiftModal(null)
    } catch (e: unknown) {
      const msg = (e as Error).message || T("pricing.errorGift")
      setError(msg)
      toast.error(msg)
    } finally {
      if (giftModal) setGiftModal({ ...giftModal, sending: false })
    }
  }

  return (
    <div className="min-h-screen pt-24 pb-16 px-4 bg-[#F8F9FA]">
      {/* Confirm Purchase Modal */}
      {confirmPurchase &&
        (() => {
          const planDef = confirmPurchase.type === "plan" ? getPlan(confirmPurchase.id) : null
          const packDef = confirmPurchase.type === "pack" ? getPack(confirmPurchase.id) : null
          const item = planDef || packDef
          const itemPrice = planDef?.priceUSD ?? packDef?.priceUSD ?? 0
          return (
            <Dialog
              open={Boolean(confirmPurchase)}
              onOpenChange={(open) => {
                if (!open) setConfirmPurchase(null)
              }}
            >
              <DialogContent className="max-w-sm">
                <DialogHeader className="text-center sm:text-center">
                  <div className="w-12 h-12 rounded-xl bg-[#88B078]/10 flex items-center justify-center mx-auto mb-3">
                    <ShoppingBag className="w-6 h-6 text-[#4F7A3A]" />
                  </div>
                  <DialogTitle className="text-lg font-semibold text-[#1A1A1A]">
                    {T("pricing.confirmTitle")}
                  </DialogTitle>
                </DialogHeader>
                <div className="space-y-3 text-sm mb-6">
                  <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                    <span className="text-[#666666]">{T("pricing.product")}</span>
                    <span className="font-medium text-[#1A1A1A]">
                      {planDef ? planName(planDef.id, locale) : packDef ? packName(packDef.id, locale) : ""}
                    </span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                    <span className="text-[#666666]">{T("pricing.price")}</span>
                    <span className="font-semibold text-[#1A1A1A]">${itemPrice.toFixed(2)} USD</span>
                  </div>
                  {planDef && (
                    <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                      <span className="text-[#666666]">{T("pricing.cycle")}</span>
                      <span className="font-medium text-[#1A1A1A]">{planPeriodSuffix(planDef.id, locale)}</span>
                    </div>
                  )}
                  {packDef && (
                    <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                      <span className="text-[#666666]">{T("pricing.analyses")}</span>
                      <span className="font-medium text-[#1A1A1A]">
                        {T("pricing.analysesCount").replace("{n}", String(packDef.analyses))}
                      </span>
                    </div>
                  )}
                </div>
                <DialogFooter className="mt-0 flex-col sm:flex-col gap-2">
                  <Button
                    onClick={() => {
                      if (confirmPurchase.type === "plan")
                        executeSubscribe(confirmPurchase.id, confirmPurchase.provider)
                      else executeBuyPack(confirmPurchase.id, confirmPurchase.provider)
                    }}
                    variant="primary"
                    className="w-full py-4"
                  >
                    <Lock className="w-4 h-4 mr-2" />
                    {T("pricing.confirmAndPay")}
                  </Button>
                  <Button onClick={() => setConfirmPurchase(null)} variant="outline" className="w-full py-3">
                    {T("common.cancel")}
                  </Button>
                </DialogFooter>
                <p className="text-xs text-center text-[#666666] mt-4">
                  {confirmPurchase.provider === "qvapay" ? T("pricing.qvapaySecure") : T("pricing.paypalSecure")}
                </p>
              </DialogContent>
            </Dialog>
          )
        })()}

      {/* Transfer Modal */}
      {selectedTransfer && (
        <Dialog
          open={Boolean(selectedTransfer)}
          onOpenChange={(open) => {
            if (!open) setSelectedTransfer(null)
          }}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader className="text-left">
              <DialogTitle className="text-lg font-semibold text-[#1A1A1A]">{T("pricing.transferTitle")}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                <span className="text-[#666666]">{T("pricing.referenceCode")}</span>
                <span className="font-mono font-medium text-[#1A1A1A]">
                  {selectedTransfer.referenceCode || selectedTransfer.reference}
                </span>
              </div>
              {(selectedTransfer.account || selectedTransfer.accountNumber) && (
                <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                  <span className="text-[#666666]">{T("pricing.accountNumber")}</span>
                  <span className="font-medium text-[#1A1A1A]">
                    {selectedTransfer.account || selectedTransfer.accountNumber}
                  </span>
                </div>
              )}
              {selectedTransfer.holder && (
                <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                  <span className="text-[#666666]">{T("pricing.holder")}</span>
                  <span className="font-medium text-[#1A1A1A]">{selectedTransfer.holder}</span>
                </div>
              )}
              <div className="flex justify-between py-2 border-b border-[#E8E8E8]">
                <span className="text-[#666666]">{T("pricing.amountToSend")}</span>
                <span className="font-medium text-[#1A1A1A]">${selectedTransfer.amount?.toFixed(2)}</span>
              </div>
            </div>
            <p className="text-xs text-[#6B6B6B] mt-4 text-center">{T("pricing.transferNote")}</p>
            <DialogFooter className="mt-4">
              <Button onClick={() => setSelectedTransfer(null)} variant="primary" className="w-full py-3">
                {T("common.gotIt")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Gift Modal */}
      {giftModal && (
        <Dialog
          open={Boolean(giftModal)}
          onOpenChange={(open) => {
            if (!open) setGiftModal(null)
          }}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader className="text-left mb-3">
              <DialogTitle className="font-semibold text-lg text-[#1A1A1A]">{T("pricing.giftTitle")}</DialogTitle>
            </DialogHeader>
            <p className="text-xs text-[#666666] mb-4">{T("pricing.giftDesc")}</p>
            <input
              type="email"
              value={giftModal.email}
              onChange={(e) => setGiftModal({ ...giftModal, email: e.target.value })}
              placeholder={T("pricing.giftPlaceholder")}
              className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm mb-3 focus:outline-none focus:ring-1 focus:ring-[#88B078] text-[#1A1A1A]"
            />
            <DialogFooter className="mt-0">
              <Button
                onClick={submitGift}
                disabled={giftModal.sending || !giftModal.email}
                variant="primary"
                className="w-full"
              >
                {giftModal.sending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                {giftModal.sending ? T("pricing.giftSending") : T("pricing.giftSend")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Trial banner */}
      {session?.user?.trialEndsAt && (
        <div className="max-w-6xl mx-auto mb-8 p-4 rounded-2xl bg-gradient-to-r from-[#FFF9E6] to-[#FFF3CC] border border-[#FCEAA6]">
          <p className="text-sm text-[#1A1A1A] font-medium text-center">
            {T("subscription.trialActive").replace(
              "{date}",
              new Date(session.user.trialEndsAt).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", {
                day: "numeric",
                month: "long",
                year: "numeric"
              })
            )}
            {new Date(session.user.trialEndsAt) < new Date() ? ` ${T("subscription.trialExpired")}` : ""}
          </p>
        </div>
      )}

      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-10">
          <Badge variant="mint" className="mb-4 rounded-full px-4 py-1.5 border-0">
            <CreditCard className="w-3.5 h-3.5 mr-2" />
            {T("pricing.badge")}
          </Badge>
          <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold mb-4 text-[#1A1A1A]">
            {T("pricing.title")}
          </h1>
          <p className="text-[#666666] max-w-lg mx-auto">{T("pricing.subtitle")}</p>
          <div className="flex items-center justify-center gap-4 mt-4 text-xs text-[#666666]">
            <span className="flex items-center gap-1">
              <Lock className="w-3 h-3 text-[#4F7A3A]" /> {T("pricing.securePayments")}
            </span>
            <span className="flex items-center gap-1">
              <Zap className="w-3 h-3 text-[#4F7A3A]" /> {T("pricing.noCommitment")}
            </span>
          </div>
        </div>

        {/* Oferta de lanzamiento */}
        <div className="max-w-2xl mx-auto mb-10 p-5 rounded-2xl bg-gradient-to-r from-[#E2ECE0] to-[#F0F5EE] border border-[#88B078]/30 text-center">
          <Badge variant="mint" className="mb-2 rounded-full px-3 py-0.5 text-xs font-bold border-0">
            {T("pricing.launchBadge")}
          </Badge>
          <p className="text-sm sm:text-base text-[#1A1A1A] font-medium">{T("pricing.launchMain")}</p>
          <p className="text-xs text-[#666666] mt-1">{T("pricing.launchSub")}</p>
        </div>

        {/* Tabs */}
        <div className="flex justify-center mb-10">
          <div className="inline-flex rounded-full bg-[#E2ECE0] p-1">
            <button
              onClick={() => setTab("subscriptions")}
              className={`flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium transition-all ${
                tab === "subscriptions" ? "bg-white shadow-sm text-[#1A1A1A]" : "text-[#666666] hover:text-[#1A1A1A]"
              }`}
            >
              <Repeat className="w-4 h-4" />
              {T("pricing.tabSubscriptions")}
            </button>
            <button
              onClick={() => setTab("packs")}
              className={`flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium transition-all ${
                tab === "packs" ? "bg-white shadow-sm text-[#1A1A1A]" : "text-[#666666] hover:text-[#1A1A1A]"
              }`}
            >
              <ShoppingBag className="w-4 h-4" />
              {T("pricing.tabPacks")}
            </button>
          </div>
        </div>

        {error && (
          <div className="max-w-md mx-auto mb-6 p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm text-center flex items-center justify-center gap-2 text-[#E07070]">
            <AlertCircle className="w-4 h-4" />
            {error}
          </div>
        )}

        {/* Subscriptions */}
        {tab === "subscriptions" && (
          <div className="grid sm:grid-cols-3 gap-5 max-w-4xl mx-auto">
            {PLANS.map((plan) => {
              const name = planName(plan.id, locale)
              return (
                <Card
                  key={plan.id}
                  className={`p-6 sm:p-8 transition-all duration-300 flex flex-col ${
                    plan.popular ? "sm:scale-[1.04] z-10 ring-2 ring-[#88B078]" : ""
                  }`}
                  aria-label={name}
                >
                  {plan.popular && (
                    <div className="mb-4">
                      <Badge variant="mint" className="rounded-full px-4 py-1 text-xs font-bold">
                        {T("pricing.mostPopular")}
                      </Badge>
                    </div>
                  )}
                  {plan.id === "ESTHETICIAN" && (
                    <div className="mb-4">
                      <Badge variant="primary" className="rounded-full px-4 py-1 text-xs font-bold">
                        {T("pricing.forClinics")}
                      </Badge>
                    </div>
                  )}

                  <div className="text-center mb-6">
                    <p className="text-lg font-semibold mb-1 text-[#1A1A1A]">{name}</p>
                    {plan.annual && annualSavingsPercent(plan) > 0 && (
                      <div className="inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#88B078] text-[#1A1A1A] mb-2">
                        {T("subscription.save").replace("{percent}", String(annualSavingsPercent(plan)))}
                      </div>
                    )}
                    {plan.priceUSD > 0 ? (
                      <>
                        <div className="flex items-baseline justify-center gap-1">
                          <span className={`font-bold text-[#1A1A1A] ${plan.popular ? "text-3xl" : "text-2xl"}`}>
                            ${plan.priceUSD.toFixed(2)}
                          </span>
                          <span className="text-sm text-[#666666]">/{planPeriodSuffix(plan.id, locale)}</span>
                        </div>
                        {plan.monthlyPrice && (
                          <p className="text-xs text-[#666666] mt-0.5">
                            {T("subscription.monthlyEquivalent").replace(
                              "{price}",
                              `$${plan.monthlyPrice.toFixed(2)}`
                            )}
                          </p>
                        )}
                        <p className="text-xs text-[#6B6B6B] mt-1">
                          ≈ {plan.priceCUP.toLocaleString(locale === "en" ? "en-US" : "es-CU")} CUP
                        </p>
                        {eurPrice(plan.id) && (
                          <p className="text-xs text-[#6B6B6B]">
                            {T("pricing.orByCard").replace("{price}", eurPrice(plan.id) || "")}
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="flex items-baseline justify-center gap-1">
                        <span className="text-2xl font-bold text-[#1A1A1A]">{T("pricing.free")}</span>
                      </div>
                    )}
                  </div>

                  <ul className="space-y-2.5 mb-6 flex-1">
                    {planFeatures(plan, locale).map((f) => (
                      <li key={f} className="flex items-start gap-2.5 text-sm text-[#666666]">
                        <CheckCircle2
                          className={`w-4 h-4 flex-shrink-0 mt-0.5 ${plan.popular ? "text-[#4F7A3A]" : ""}`}
                        />
                        {f}
                      </li>
                    ))}
                  </ul>

                  {plan.priceUSD > 0 ? (
                    <div className="flex flex-col gap-2">
                      {tropipayEnabled && (
                        <Button
                          onClick={() => handleSubscribe(plan.id, "tropipay")}
                          disabled={isLoadingPlan(plan.id)}
                          variant={plan.popular ? "primary" : "secondary"}
                          className="w-full py-4"
                          aria-label={`${name} - TropiPay`}
                        >
                          {loading === `${plan.id}-tropipay` ? (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <CreditCard className="w-4 h-4 mr-2" />
                          )}
                          {loading === `${plan.id}-tropipay` ? getPaymentLoadingText() : T("pricing.payByCard")}
                        </Button>
                      )}
                      {qvapayEnabled && (
                        <Button
                          onClick={() => handleSubscribe(plan.id, "qvapay")}
                          disabled={isLoadingPlan(plan.id)}
                          variant={plan.popular ? "primary" : "secondary"}
                          className="w-full py-4"
                          aria-label={`${name} - QvaPay`}
                        >
                          {loading === `${plan.id}-qvapay` ? (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <WalletCards className="w-4 h-4 mr-2" />
                          )}
                          {loading === `${plan.id}-qvapay` ? getPaymentLoadingText() : T("pricing.payByQvapay")}
                        </Button>
                      )}
                      {paypalEnabled && (
                        <Button
                          onClick={() => handleSubscribe(plan.id, "paypal")}
                          disabled={isLoadingPlan(plan.id)}
                          variant={plan.popular ? "primary" : "secondary"}
                          className="w-full py-4"
                          aria-label={`${name} - PayPal`}
                        >
                          {loading === `${plan.id}-paypal` ? (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <WalletCards className="w-4 h-4 mr-2" />
                          )}
                          {loading === `${plan.id}-paypal` ? getPaymentLoadingText() : T("pricing.payByPaypal")}
                        </Button>
                      )}
                      <Button
                        onClick={() => handleTransfer(plan.id, plan.priceUSD)}
                        disabled={isLoadingPlan(plan.id)}
                        variant="outline"
                        className="w-full py-4"
                        aria-label={`${name} - Transfermóvil`}
                      >
                        {loading === `${plan.id}-transfer` ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <CreditCard className="w-4 h-4 mr-2" />
                        )}
                        {loading === `${plan.id}-transfer`
                          ? getPaymentLoadingText()
                          : T("pricing.payByTransfermovil")}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      onClick={() => router.push("/analysis")}
                      variant="secondary"
                      className="w-full py-5"
                      aria-label={T("home.cta.startFree")}
                    >
                      {T("home.cta.startFree")}
                    </Button>
                  )}
                </Card>
              )
            })}
          </div>
        )}

        {/* Packs */}
        {tab === "packs" && (
          <div className="grid sm:grid-cols-3 gap-5 max-w-4xl mx-auto">
            {PACKS.map((pack) => {
              const name = packName(pack.id, locale)
              return (
                <Card
                  key={pack.id}
                  className={`p-6 sm:p-8 transition-all duration-300 flex flex-col ${
                    pack.popular ? "sm:scale-[1.04] z-10 ring-2 ring-[#88B078]" : ""
                  }`}
                  aria-label={name}
                >
                  {pack.popular && (
                    <div className="mb-4">
                      <Badge variant="mint" className="rounded-full px-4 py-1 text-xs font-bold">
                        {T("pricing.mostPopular")}
                      </Badge>
                    </div>
                  )}

                  {!pack.popular && (
                    <div className="mb-4">
                      <Badge variant="outline" className="rounded-full px-3 py-1 text-xs">
                        {T("pricing.analysesCount").replace("{n}", String(pack.analyses))}
                      </Badge>
                    </div>
                  )}

                  <div className="text-center mb-6">
                    <div className="w-10 h-10 rounded-xl bg-[#88B078]/10 flex items-center justify-center mx-auto mb-3">
                      <ShoppingBag className="w-5 h-5 text-[#4F7A3A]" />
                    </div>
                    <p className="text-lg font-semibold mb-1 text-[#1A1A1A]">{name}</p>
                    <div className="flex items-baseline justify-center gap-1">
                      <span className={`font-bold text-[#1A1A1A] ${pack.popular ? "text-3xl" : "text-2xl"}`}>
                        ${pack.priceUSD.toFixed(2)}
                      </span>
                      <span className="text-sm text-[#666666]">USD</span>
                    </div>
                    <p className="text-xs text-[#6B6B6B] mt-1">
                      ≈ {pack.priceCUP.toLocaleString(locale === "en" ? "en-US" : "es-CU")} CUP
                    </p>
                    <p className="text-xs text-[#666666] mt-2">
                      <span className="text-[#1A1A1A] font-medium">{pack.analyses}</span>{" "}
                      {T("pricing.analyses")} · {T("pricing.valid30Days")}
                    </p>
                  </div>

                  <ul className="space-y-2.5 mb-6 flex-1">
                    {packFeatures(pack, locale).map((f) => (
                      <li key={f} className="flex items-start gap-2.5 text-sm text-[#666666]">
                        <CheckCircle2
                          className={`w-4 h-4 flex-shrink-0 mt-0.5 ${pack.popular ? "text-[#4F7A3A]" : ""}`}
                        />
                        {f}
                      </li>
                    ))}
                  </ul>

                  <div className="flex flex-col gap-2">
                    {qvapayEnabled && (
                      <Button
                        onClick={() => handleBuyPack(pack.id, "qvapay")}
                        disabled={isLoadingPlan(pack.id)}
                        variant={pack.popular ? "primary" : "secondary"}
                        className="w-full py-4"
                        aria-label={`${name} - QvaPay`}
                      >
                        {loading === `${pack.id}-qvapay` ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <WalletCards className="w-4 h-4 mr-2" />
                        )}
                        {loading === `${pack.id}-qvapay` ? getPaymentLoadingText() : T("pricing.payByQvapay")}
                      </Button>
                    )}
                    {paypalEnabled && (
                      <Button
                        onClick={() => handleBuyPack(pack.id, "paypal")}
                        disabled={isLoadingPlan(pack.id)}
                        variant={pack.popular ? "primary" : "secondary"}
                        className="w-full py-4"
                        aria-label={`${name} - PayPal`}
                      >
                        {loading === `${pack.id}-paypal` ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <WalletCards className="w-4 h-4 mr-2" />
                        )}
                        {loading === `${pack.id}-paypal` ? getPaymentLoadingText() : T("pricing.payByPaypal")}
                      </Button>
                    )}
                    <Button
                      onClick={() => handleTransfer(pack.id, pack.priceUSD)}
                      disabled={isLoadingPlan(pack.id)}
                      variant="outline"
                      className="w-full py-4"
                      aria-label={`${name} - Transfermóvil`}
                    >
                      {loading === `${pack.id}-transfer` ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <CreditCard className="w-4 h-4 mr-2" />
                      )}
                      {loading === `${pack.id}-transfer` ? getPaymentLoadingText() : T("pricing.payByTransfermovil")}
                    </Button>
                    {paypalEnabled && (
                      <Button
                        onClick={() => handleGiftPack(pack.id)}
                        disabled={isLoadingPlan(pack.id)}
                        variant="outline"
                        className="w-full py-2.5 text-xs border-[#88B078] text-[#4F7A3A] hover:bg-[#E2ECE0]"
                      >
                        <CreditCard className="w-3.5 h-3.5 mr-1.5" />
                        {T("pricing.giftButton")}
                      </Button>
                    )}
                  </div>
                </Card>
              )
            })}
          </div>
        )}

        {/* Currencies badge */}
        <div className="flex flex-wrap items-center justify-center gap-3 mt-12">
          <span className="text-xs text-[#666666] mr-2">{T("pricing.accepted")}</span>
          <Badge variant="outline" className="rounded-full px-3 py-1.5 gap-1.5 text-xs">
            <DollarSign className="w-3 h-3 text-[#4F7A3A]" />
            USD
          </Badge>
          <Badge variant="outline" className="rounded-full px-3 py-1.5 gap-1.5 text-xs">
            <Coins className="w-3 h-3 text-[#4F7A3A]" />
            CUP
            <span className="text-[#6B6B6B]">1 USD ≈ {CUP_RATE} CUP</span>
          </Badge>
        </div>

        <p className="text-xs text-[#6B6B6B] text-center max-w-md mx-auto mt-6">{T("pricing.paymentsNote")}</p>
        <p className="text-xs text-[#6B6B6B] text-center mt-2">
          <Link href="/refunds" className="underline hover:text-[#4F7A3A]">
            {T("pricing.refundsLink")}
          </Link>
        </p>
      </div>
    </div>
  )
}
