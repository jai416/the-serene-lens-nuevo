"use client"

import { useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { CheckCircle2, Loader2, LogIn, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { apiFetch } from "@/lib/csrf-client"

interface PlanOption {
  id: string
  name: string
  priceCUP: number
  period: string
}

interface ManualTransferFormProps {
  plans: PlanOption[]
}

/**
 * Formulario de registro del pago por Transfermóvil.
 *
 * Envía el ID de la transferencia + plan + email al endpoint
 * `/api/payments/transfermovil/manual`, que deja el pago en `pending`.
 */
export default function ManualTransferForm({ plans }: ManualTransferFormProps) {
  const { data: session, status: sessionStatus } = useSession()
  const [email, setEmail] = useState("")
  const [plan, setPlan] = useState(plans[0]?.id ?? "")
  const [referenceCode, setReferenceCode] = useState("")
  const [amountCUP, setAmountCUP] = useState<string>("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{ referenceCode: string; message: string } | null>(null)

  const selected = plans.find((p) => p.id === plan)
  const sessionEmail = session?.user?.email ?? ""

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await apiFetch("/api/payments/transfermovil/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: (email.trim() || sessionEmail).trim(),
          plan,
          referenceCode: referenceCode.trim(),
          ...(amountCUP.trim() ? { amountCUP: Number(amountCUP.trim()) } : {})
        })
      })
      const data = await res.json()
      const payload = data?.data ?? data
      if (!res.ok) {
        throw new Error(payload?.error?.message || payload?.message || "No pudimos registrar el pago")
      }
      setSuccess({
        referenceCode: payload.referenceCode,
        message: payload.message || "Pago recibido."
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos registrar el pago")
    } finally {
      setLoading(false)
    }
  }

  if (sessionStatus === "loading") {
    return (
      <div className="flex items-center gap-2 text-sm text-[#666666] py-6">
        <Loader2 className="w-4 h-4 animate-spin" />
        Comprobando tu sesión…
      </div>
    )
  }

  if (sessionStatus !== "authenticated") {
    return (
      <div className="border border-[#E8E4DC] rounded-2xl p-6 bg-[#FBF8F1]">
        <h2 className="font-serif text-xl font-semibold mb-2">Inicia sesión para registrar tu pago</h2>
        <p className="text-sm text-[#3E463D] mb-4">
          El pago se registra contra tu cuenta, así que necesitamos que entres antes de enviarlo. Te volvemos a esta
          página al terminar.
        </p>
        <Button variant="primary" asChild>
          <Link href="/login?callbackUrl=/pricing/transfermovil">
            <LogIn className="w-4 h-4 mr-2" />
            Iniciar sesión
          </Link>
        </Button>
      </div>
    )
  }

  if (success) {
    return (
      <div className="border border-[#E2ECE0] bg-[#EDF3EA] rounded-2xl p-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-6 h-6 text-[#4F7A3A] mt-0.5 shrink-0" />
          <div>
            <h2 className="font-serif text-xl font-semibold mb-1">Pago registrado</h2>
            <p className="text-sm text-[#3E463D] mb-3">{success.message}</p>
            <p className="text-sm text-[#666666]">
              Referencia: <strong className="font-mono">{success.referenceCode}</strong>
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="tm-email" className="block text-sm font-medium mb-1.5">
          Correo con el que te registraste
        </label>
        <Input
          id="tm-email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={sessionEmail || "tu@correo.com"}
        />
        <p className="text-xs text-[#666666] mt-1.5">
          Debe ser el correo de tu cuenta ({sessionEmail || "el de tu cuenta"}).
        </p>
      </div>

      <div>
        <label htmlFor="tm-plan" className="block text-sm font-medium mb-1.5">
          Plan que compraste
        </label>
        <select
          id="tm-plan"
          required
          value={plan}
          onChange={(e) => {
            setPlan(e.target.value)
            const next = plans.find((p) => p.id === e.target.value)
            setAmountCUP(next ? String(next.priceCUP) : "")
          }}
          className="w-full h-11 rounded-lg border border-[#E8E8E8] bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7A3A]"
        >
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — {p.priceCUP} CUP {p.period}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="tm-reference" className="block text-sm font-medium mb-1.5">
          ID de tu transferencia
        </label>
        <Input
          id="tm-reference"
          required
          value={referenceCode}
          onChange={(e) => setReferenceCode(e.target.value)}
          placeholder="El número de referencia de tu comprobante"
          className="font-mono"
        />
        <p className="text-xs text-[#666666] mt-1.5">
          Si te dimos un código con prefijo TRF-, escribe ese mismo código.
        </p>
      </div>

      <div>
        <label htmlFor="tm-amount" className="block text-sm font-medium mb-1.5">
          Importe transferido (CUP) <span className="text-[#666666]">(opcional)</span>
        </label>
        <Input
          id="tm-amount"
          type="number"
          min="1"
          step="1"
          value={amountCUP}
          onChange={(e) => setAmountCUP(e.target.value)}
          placeholder={selected ? String(selected.priceCUP) : ""}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-[#B91C1C]">
          {error}
        </p>
      )}

      <Button type="submit" variant="primary" className="w-full" disabled={loading}>
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            Registrando…
          </>
        ) : (
          <>
            <Send className="w-4 h-4 mr-2" />
            Registrar mi pago
          </>
        )}
      </Button>

      <p className="text-xs text-[#666666]">
        Tu pago no se activa solo: un miembro del equipo lo valida contra el extracto y activa tu plan.
      </p>
    </form>
  )
}
