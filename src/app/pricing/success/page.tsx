"use client"

import { useEffect, useRef, useState } from "react"
import { useSession } from "next-auth/react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { CheckCircle2, ArrowRight, CreditCard, Loader2, AlertCircle, Clock } from "lucide-react"
import { apiFetch } from "@/lib/csrf-client"
import { trackTrialToPaid } from "@/lib/tracking"

/**
 * PHASE 2 — Estados de confirmación de pago:
 *  - "verifying": consultando al servidor.
 *  - "confirmed": el servidor confirmó el pago (COMPLETED + importe ok).
 *  - "pending":   sin identificador de pago o pago aún no confirmado (NUNCA muestra éxito).
 *  - "error":     la verificación falló o el importe no coincide.
 * El éxito solo se muestra tras `confirmed`: nunca por llegar a la página.
 */
type VerifyState = "verifying" | "confirmed" | "pending" | "error"

function serverMessage(data: unknown, fallback: string): string {
  const d = data as { error?: unknown; message?: unknown } | null
  if (d && typeof d === "object") {
    if (d.error && typeof d.error === "object" && "message" in d.error) {
      const msg = (d.error as { message?: unknown }).message
      if (typeof msg === "string" && msg) return msg
    }
    if (typeof d.error === "string" && d.error) return d.error
    if (typeof d.message === "string" && d.message) return d.message
  }
  return fallback
}

export default function PricingSuccessPage() {
  const { data: session } = useSession()
  const searchParams = useSearchParams()
  const rawToken = searchParams.get("token")
  const token = rawToken && rawToken.trim() ? rawToken.trim() : null
  // FASE B: QvaPay añade transaction_uuid/remote_id a su URL de Éxito;
  // PayPal añade ?token=. Se atiende el canal que esté presente.
  const rawQvapay = searchParams.get("transaction_uuid")
  const qvapayTx = rawQvapay && rawQvapay.trim() ? rawQvapay.trim() : null
  // TropiPay vuelve con ?provider=tropipay&token={id del pago local}: el token
  // es el id de nuestro `Payment`, no una orden de PayPal ⇒ va a su propio verify.
  const rawProvider = searchParams.get("provider")
  const payProvider: "paypal" | "qvapay" | "tropipay" | null = qvapayTx
    ? "qvapay"
    : token && rawProvider === "tropipay"
      ? "tropipay"
      : token
        ? "paypal"
        : null
  const payOrderId = qvapayTx ?? token

  const [state, setState] = useState<VerifyState>(payOrderId ? "verifying" : "pending")
  const [error, setError] = useState<string | null>(null)
  const [giftCode, setGiftCode] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const trackedRef = useRef(false)

  useEffect(() => {
    // Sin identificador de pago no hay nada que verificar: el estado inicial
    // ("pending") ya refleja que aún no hay confirmación del servidor.
    if (!payOrderId || !payProvider) return

    let cancelled = false

    const verify = async () => {
      setState("verifying")
      try {
        const endpoint =
          payProvider === "qvapay"
            ? "/api/payments/verify-qvapay"
            : payProvider === "tropipay"
              ? "/api/payments/verify-tropipay"
              : "/api/payments/verify"
        const res = await apiFetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            payProvider === "qvapay"
              ? { qvapayTransactionId: payOrderId }
              : payProvider === "tropipay"
                ? { paymentId: payOrderId }
                : { paypalOrderId: payOrderId }
          )
        })
        const data = await res.json()
        if (cancelled) return

        if (data?.data?.completed || data?.data?.alreadyCompleted) {
          setState("confirmed")
          if (data?.data?.giftCode) setGiftCode(data.data.giftCode)
          // Embudo: este usuario tenía prueba activa y acaba de pagar
          if (session?.user?.trialEndsAt && !trackedRef.current) {
            trackedRef.current = true
            trackTrialToPaid(payProvider, session.user.plan || "unknown", 0)
          }
        } else if (res.ok) {
          // El servidor respondió pero aún no confirma: nada de éxito falso.
          setState("pending")
          setError(
            "El pago aún está pendiente de confirmación. Si ya pagaste, se activará en unos minutos; puedes reintentar."
          )
        } else {
          setState("error")
          setError(serverMessage(data, "No se pudo confirmar el pago. Revisa el estado en tu cuenta."))
        }
      } catch {
        if (!cancelled) {
          setState("error")
          setError("No se pudo verificar el pago. Intenta de nuevo.")
        }
      }
    }

    verify()
    return () => {
      cancelled = true
    }
  }, [payOrderId, payProvider, session, attempt])

  if (state === "verifying") {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 py-16">
        <Card className="max-w-md w-full p-8 text-center">
          <CardContent className="p-0 space-y-6">
            <Loader2 className="w-12 h-12 text-[#4F7A3A] mx-auto animate-spin" />
            <div>
              <h1 className="font-serif text-2xl font-semibold text-[#1A1A1A] mb-2">Verificando tu pago...</h1>
              <p className="text-sm text-[#666666]">Estamos confirmando tu pago. Esto solo toma unos segundos.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const isConfirmed = state === "confirmed"
  const isPending = state === "pending"
  const heading = isConfirmed
    ? "¡Gracias por tu compra!"
    : isPending
      ? "Estamos confirmando tu pago"
      : "No pudimos confirmar tu pago"
  const badgeLabel = isConfirmed ? "Pago Exitoso" : "Pago Pendiente"
  const bodyText = isConfirmed
    ? giftCode
      ? "El pago del regalo se confirmó. Comparte este código con la persona destinataria:"
      : "Tu plan ha sido activado. Ya puedes disfrutar de todas las funciones."
    : error || "Si acabas de pagar, tu plan se activará en unos minutos. No necesitas hacer nada más."

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-16">
      <Card className="max-w-md w-full p-8 text-center">
        <CardContent className="p-0 space-y-6">
          <div
            className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${isConfirmed ? "bg-[#88B078]/20" : "bg-amber-100"}`}
          >
            {isConfirmed ? (
              <CheckCircle2 className="w-8 h-8 text-[#4F7A3A]" />
            ) : state === "error" ? (
              <AlertCircle className="w-8 h-8 text-red-500" />
            ) : (
              <Clock className="w-8 h-8 text-amber-600" />
            )}
          </div>

          <div>
            <Badge
              variant={isConfirmed ? "primary" : "default"}
              className={`mb-4 rounded-full px-4 py-1.5 border-0 ${isConfirmed ? "" : "bg-amber-100 text-amber-800"}`}
            >
              <CreditCard className="w-3.5 h-3.5 mr-2" />
              {badgeLabel}
            </Badge>
            <h1 className="font-serif text-2xl font-semibold text-[#1A1A1A] mb-2">{heading}</h1>
            <p className="text-sm text-[#666666]">{bodyText}</p>
            {giftCode && isConfirmed && (
              <div className="mt-3 p-3 rounded-xl bg-[#F8F9FA] border border-[#E8E8E8]">
                <p className="font-mono text-lg font-bold text-[#1A1A1A] select-all">{giftCode}</p>
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(giftCode)
                  }}
                  className="mt-2 text-xs text-[#4F7A3A] hover:underline"
                >
                  Copiar código
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3">
            {payOrderId && !isConfirmed && (
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setError(null)
                  setAttempt((a) => a + 1)
                }}
              >
                Reintentar verificación
              </Button>
            )}
            <Button variant="primary" className="w-full" asChild>
              <Link href="/dashboard">
                Ir al Dashboard
                <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
            {isConfirmed && (
              <Button variant="secondary" className="w-full" asChild>
                <Link href="/analysis">Comenzar un análisis</Link>
              </Button>
            )}
          </div>

          {session && <p className="text-xs text-[#6B6B6B]">Sesión activa como {session.user.email}</p>}
        </CardContent>
      </Card>
    </div>
  )
}
