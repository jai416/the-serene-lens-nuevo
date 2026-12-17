"use client"

import { useState, useEffect, useCallback } from "react"
import { useSession } from "next-auth/react"
import { redirect } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, CheckCircle2, ShieldCheck, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { formatDate } from "@/lib/utils"
import { getPlan } from "@/lib/pricing"
import { toast } from "sonner"
import { apiFetch } from "@/lib/csrf-client"
import { ListSkeleton } from "@/components/ui/skeleton"
import { useLocale } from "@/lib/locale/locale-context"
import { t } from "@/lib/locale/translations"

interface Transfer {
  id: string
  referenceCode: string
  plan: string
  amount: number
  currency: string
  status: string
  createdAt: string
  validatedAt: string | null
  activatedAt: string | null
  userId: string
  validatedById: string | null
  activatedById: string | null
  user: { name: string | null; email: string }
  validator: { name: string } | null
  activator: { name: string } | null
}

const statusConfig: Record<string, { label: string; variant: "secondary" | "success" | "primary" | "outline" }> = {
  pending: { label: "Pendiente", variant: "secondary" },
  validated: { label: "Validado", variant: "success" },
  activated: { label: "Activado", variant: "primary" },
  cancelled: { label: "Rechazado", variant: "outline" }
}

export default function AdminTransfersPage() {
  const { locale } = useLocale()
  const { data: session, status } = useSession()
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState("all")

  const userRole = session?.user?.role ?? ""
  const isAdmin = userRole === "ADMIN"
  const canValidate = isAdmin || userRole === "VALIDATOR"

  const getTransfers = useCallback(
    async (pg = 1) => {
      try {
        const res = await fetch(
          `/api/admin/transfers?page=${pg}&limit=50${statusFilter !== "all" ? `&status=${statusFilter}` : ""}`
        )
        if (!res.ok) throw new Error("Error al cargar")
        const d = await res.json()
        const payload = d?.data || d
        setTransfers(payload?.transfers || payload || [])
      } catch {
        toast.error("Error al cargar transferencias")
      } finally {
        setLoading(false)
      }
    },
    [statusFilter]
  )

  useEffect(() => {
    if (session && !canValidate) return
    if (session && canValidate) getTransfers()
  }, [session, canValidate, getTransfers])

  const handleValidate = useCallback(
    async (referenceCode: string) => {
      try {
        const res = await apiFetch("/api/payments/validate-transfer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ referenceCode })
        })
        const d = await res.json()
        if (!res.ok) throw new Error(d?.error || "Error al validar")
        toast.success("Pago validado correctamente")
        getTransfers()
      } catch (e: any) {
        toast.error(e.message || "Error al validar transferencia")
      }
    },
    [getTransfers]
  )

  const handleReject = useCallback(
    async (referenceCode: string) => {
      const okConfirm = window.confirm(
        `¿Rechazar la transferencia ${referenceCode}? El pago no se activará y no se puede deshacer.`
      )
      if (!okConfirm) return
      try {
        const res = await apiFetch("/api/payments/cancel-transfer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ referenceCode })
        })
        const d = await res.json()
        if (!res.ok) throw new Error(d?.error?.message || d?.error || "Error al rechazar")
        toast.success("Transferencia rechazada")
        getTransfers()
      } catch (e: any) {
        toast.error(e.message || "Error al rechazar transferencia")
      }
    },
    [getTransfers]
  )

  const handleActivate = useCallback(
    async (referenceCode: string) => {
      try {
        const res = await apiFetch("/api/payments/activate-transfer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ referenceCode })
        })
        const d = await res.json()
        if (!res.ok) throw new Error(d?.error || "Error al activar")
        toast.success("Acceso activado correctamente")
        getTransfers()
      } catch (e: any) {
        toast.error(e.message || "Error al activar acceso")
      }
    },
    [getTransfers]
  )

  if (status === "loading")
    return (
      <div className="min-h-screen pt-24 flex items-center justify-center">
        <ListSkeleton rows={5} />
      </div>
    )
  if (!session || !canValidate) redirect("/")

  const showActions = (t: Transfer) => {
    const rejectButton = (t: Transfer) =>
      isAdmin ? (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Rechazar transferencia ${t.referenceCode}`}
          className="text-xs border-[#E07070] text-[#B91C1C] hover:bg-[#FEE2E2] ml-2"
          onClick={() => handleReject(t.referenceCode)}
        >
          <XCircle className="w-3 h-3 mr-1" />
          Rechazar
        </Button>
      ) : null

    if (t.status === "pending" && canValidate) {
      return (
        <>
          <Button
            size="sm"
            variant="outline"
            className="text-xs border-[#88B078] text-[#1A1A1A] hover:bg-[#88B078]/20"
            onClick={() => handleValidate(t.referenceCode)}
          >
            <CheckCircle2 className="w-3 h-3 mr-1" />
            Validar Pago
          </Button>
          {rejectButton(t)}
        </>
      )
    }
    if (t.status === "validated" && isAdmin) {
      return (
        <>
          <Button
            size="sm"
            variant="outline"
            className="text-xs border-[#88B078] text-[#1A1A1A] hover:bg-[#88B078]/20"
            onClick={() => handleActivate(t.referenceCode)}
          >
            <ShieldCheck className="w-3 h-3 mr-1" />
            Activar Acceso
          </Button>
          {rejectButton(t)}
        </>
      )
    }
    if (t.status === "activated") {
      return <span className="text-xs text-[#666666]">Completado</span>
    }
    if (t.status === "cancelled") {
      return <span className="text-xs text-[#666666]">Rechazado</span>
    }
    return null
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] pt-24 pb-16 px-4">
      <div className="max-w-6xl mx-auto">
        <div className="mb-8">
          <Link href="/admin" className="text-sm text-[#666666] hover:text-[#1A1A1A]">
            {t("common.back", locale)}
          </Link>
          <Badge variant="secondary" className="mb-4 rounded-full px-4 py-1.5">
            <ShieldCheck className="w-3.5 h-3.5 mr-2" />
            Transferencias
          </Badge>
          <h1 className="font-serif text-3xl font-semibold mb-2">
            Gestión de <span className="gradient-text">Transferencias</span>
          </h1>
          <p className="text-sm text-[#666666]">Valida y activa pagos por transferencia bancaria</p>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          {[
            { key: "all", label: "Todas" },
            { key: "pending", label: "Pendientes" },
            { key: "validated", label: "Validadas" },
            { key: "activated", label: "Activadas" },
            { key: "cancelled", label: "Rechazadas" }
          ].map((f) => (
            <Button
              key={f.key}
              size="sm"
              variant={statusFilter === f.key ? "primary" : "outline"}
              aria-pressed={statusFilter === f.key}
              className="text-xs"
              onClick={() => {
                setStatusFilter(f.key)
                setLoading(true)
              }}
            >
              {f.label}
            </Button>
          ))}
        </div>

        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E8E8E8]">
                  <th className="text-left p-4 font-medium text-[#666666]">Cliente</th>
                  <th className="text-left p-4 font-medium text-[#666666]">Plan</th>
                  <th className="text-left p-4 font-medium text-[#666666]">Monto</th>
                  <th className="text-left p-4 font-medium text-[#666666]">Referencia</th>
                  <th className="text-left p-4 font-medium text-[#666666]">Fecha</th>
                  <th className="text-left p-4 font-medium text-[#666666]">Estado</th>
                  <th className="text-left p-4 font-medium text-[#666666]">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-[#666666]">
                      Cargando transferencias...
                    </td>
                  </tr>
                ) : transfers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-[#666666]">
                      No hay transferencias registradas
                    </td>
                  </tr>
                ) : (
                  transfers.map((t) => {
                    const cfg = statusConfig[t.status] || { label: t.status, variant: "secondary" as const }
                    const planDef = getPlan(t.plan)
                    return (
                      <tr key={t.id} className="border-b border-[#E8E8E8] hover:bg-[#E2ECE0] transition-colors">
                        <td className="p-4">
                          <p className="font-medium">{t.user.name || "—"}</p>
                          <p className="text-xs text-[#666666]">{t.user.email}</p>
                        </td>
                        <td className="p-4">{t.plan}</td>
                        <td className="p-4 font-medium">
                          {planDef ? (
                            <>
                              {planDef.priceCUP.toLocaleString("es-CU")} CUP
                              <span className="block text-xs text-[#666666]">${t.amount.toFixed(2)}</span>
                            </>
                          ) : (
                            <span className="text-xs text-[#666666]">${t.amount.toFixed(2)}</span>
                          )}
                        </td>
                        <td className="p-4 text-xs text-[#666666] font-mono">{t.referenceCode}</td>
                        <td className="p-4 text-xs text-[#666666]">{formatDate(t.createdAt)}</td>
                        <td className="p-4">
                          <Badge variant={cfg.variant} className="text-[10px]">
                            {cfg.label}
                          </Badge>
                        </td>
                        <td className="p-4">{showActions(t)}</td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  )
}
